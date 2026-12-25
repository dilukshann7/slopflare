import type { Row } from './resource.ts';

/* ---------- Endpoints ---------- */

export const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS', 'CONNECT', 'TRACE'];

export interface Endpoint {
  method: string;
  /** Can have variables for whole parts, such as {hostVar1}.example.com. */
  host: string;
  /** The path. Variables are in braces. */
  endpoint: string;
}

/** What Cloudflare recommends as a limit for one session. */
export interface Limits {
  period_seconds: number;
  suggested_threshold: number;
  p50: number;
  p90: number;
  p99: number;
  requests: number;
  auth_id_tokens: number;
}

export interface Operation extends Endpoint {
  operation_id: string;
  last_updated: string;
  features?: { schema_info?: { active_schema?: { id?: string; name?: string } | null } | null; thresholds?: Partial<Limits> | null } | null;
  /** The published schema has this only in the answer to a change of labels. */
  labels?: { name: string }[] | null;
}

export interface Found extends Endpoint {
  id: string;
  state: 'review' | 'saved' | 'ignored';
  /** How Cloudflare noticed it. */
  origin?: string[] | null;
  last_updated: string;
  features?: { traffic_stats?: { requests: number; period_seconds: number } | null } | null;
}

const HOST_PART = /^(\{[^{}]+\}|[a-z\d_]([a-z\d_-]*[a-z\d_])?)$/i;

/** Why Cloudflare would not take this endpoint, or null. */
export function endpointProblem({ method, host, endpoint }: Endpoint): string | null {
  if (!METHODS.includes(method)) return `“${method}” is not a method, such as GET.`;
  if (!host) return 'Host is required.';
  const parts = host.split('.');
  if (parts.some((p) => /[{}]/.test(p) && !HOST_PART.test(p))) return 'A variable has to stand for a whole part of the hostname, such as {hostVar1}.example.com.';
  if (host.length > 255 || parts.length < 2 || !parts.every((p) => HOST_PART.test(p))) return `“${host}” is not a hostname, such as api.example.com.`;
  if (!endpoint.startsWith('/')) return 'The path has to start with a slash.';
  if (/[?#]/.test(endpoint)) return `Leave out what follows the path in “${endpoint}”. Cloudflare compares only the path.`;
  if (/\s/.test(endpoint) || endpoint.length > 4096) return 'The path is not valid. It may have no spaces and at most 4,096 characters.';
  if (/[{}]/.test(endpoint.replace(/\{[^{}/]+\}/g, ''))) return `“${endpoint}” has a brace without its other half. A variable looks like {id}.`;
  return null;
}

/** Small letters, except in the names of variables. */
export const tidyHost = (host: string) => host.trim().replace(/\{[^{}]*\}|[A-Z]+/g, (part) => (part.startsWith('{') ? part : part.toLowerCase()));

/** The same for endpoints that Cloudflare treats as one: it renames every variable. */
export const identity = ({ method, host, endpoint }: Endpoint) => `${method} ${host.toLowerCase()}${endpoint}`.replace(/\{[^{}]*\}/g, '{}');

/** Files with such a list. A path can have commas, so a table with them is not one. */
export const ENDPOINT_FILES = '.txt';

/** Reads "GET api.example.com/users/{id}", one per line. A line without a host gets `host`. */
export function parseEndpoints(text: string, host: string): Endpoint[] {
  const found = new Map<string, Endpoint>();
  for (const [i, line] of text.split('\n').entries()) {
    if (!line.trim()) continue;
    const fail = (why: string) => { throw new Error(`Line ${i + 1}: ${why}`); };
    const [method, ...rest] = line.trim().split(/\s+/);
    if (!METHODS.includes(method.toUpperCase())) fail('Start with a method, such as GET.');
    const address = rest.join('').replace(/^https?:\/\//i, ''), slash = address.indexOf('/');
    if (rest.length > 2 || slash < 0) fail('Write the host and the path after the method, such as GET api.example.com/users.');
    const endpoint = { method: method.toUpperCase(), host: tidyHost(address.slice(0, slash) || host), endpoint: address.slice(slash) };
    const problem = endpointProblem(endpoint);
    if (problem) fail(problem);
    found.set(identity(endpoint), endpoint);
  }
  if (!found.size) throw new Error('Enter at least one endpoint.');
  return [...found.values()];
}

/** How many endpoints a plan can save, as the documentation says. Enterprise plans differ. */
export const endpointLimit = (plan: string) => (/^free/i.test(plan) ? 100 : /^pro/i.test(plan) ? 250 : /^business/i.test(plan) ? 500 : undefined);

const SPANS: [number, string][] = [[86_400, 'day'], [3600, 'hour'], [60, 'minute'], [1, 'second']];
/** "hour", or "10 minutes", for use after "per". */
export function span(seconds: number): string {
  const [size, unit] = SPANS.find(([s]) => seconds >= s && seconds % s === 0) ?? [1, 'second'];
  return seconds === size ? unit : `${seconds / size} ${unit}s`;
}

/* ---------- Labels ---------- */

/** Labels that Cloudflare gives to endpoints with a risk, as its documentation explains them. */
const RISKS: Record<string, string> = {
  'cf-risk-missing-auth': 'No session identifier',
  'cf-risk-mixed-auth': 'Session identifier not always sent',
  'cf-risk-sensitive': 'Sensitive data in answers',
  'cf-risk-missing-schema': 'No schema in use',
  'cf-risk-errors-anomaly': 'More errors than usual',
  'cf-risk-latency-anomaly': 'Slower than usual',
  'cf-risk-size-anomaly': 'Larger answers than usual',
  'cf-risk-bola-enumeration': 'Someone tries many IDs',
  'cf-risk-bola-pollution': 'Same parameter sent twice',
  'cf-risk-zombie': 'No traffic for 32 days',
};
export const labelText = (name: string) => RISKS[name] ?? name;
export const isRisk = (name: string) => name.startsWith('cf-risk-');

/** Body for adding or taking off labels. Lists without an entry are refused. */
export const labelBody = (ids: string[], labels: { name: string; source: string }[]) => {
  const named = (source: string) => { const names = labels.filter((l) => l.source === source).map((l) => l.name); return names.length ? { [source]: { labels: names } } : {}; };
  return { selector: { include: { operation_ids: ids } }, ...named('user'), ...named('managed') };
};

export interface Traffic {
  requests: Map<string, number>;
  labels: Map<string, string[]>;
}

/** Adds up requests by endpoint. An endpoint has several groups if its labels changed meanwhile. */
export function tallyTraffic(groups: { count: number; dimensions: { webAssetsOperationId?: string; webAssetsLabelsManaged?: string[] | null } }[]): Traffic {
  const requests = new Map<string, number>(), labels = new Map<string, string[]>();
  for (const { count, dimensions: { webAssetsOperationId: id, webAssetsLabelsManaged: names } } of groups) {
    if (!id) continue;
    requests.set(id, (requests.get(id) ?? 0) + count);
    labels.set(id, [...new Set([...(labels.get(id) ?? []), ...(names ?? [])])]);
  }
  return { requests, labels };
}

/* ---------- Schema checks ---------- */

export type Answer = 'none' | 'log' | 'block';
export const ANSWERS: Record<Answer, string> = { none: 'Do nothing', log: 'Log', block: 'Block' };

export interface Checks {
  validation_default_mitigation_action: Answer;
  /** "none" stops every check, whatever else is set. */
  validation_override_mitigation_action?: 'none' | null;
}

/** Whether a request can be refused, once nothing stops the checks. What could not be loaded counts as Block, so that nobody is surprised by it. */
export const canBlock = (checks: Checks | undefined, own: Iterable<Answer> | undefined) => !checks || !own || checks.validation_default_mitigation_action === 'block' || [...own].includes('block');

export interface SchemaFacts {
  version: string;
  title?: string;
  /** Hostnames of the servers. */
  hosts: string[];
  /** What may not work, although Cloudflare may take the document. */
  notes: string[];
}

/** Looks into an OpenAPI document, as JSON or YAML, for what Cloudflare does not support. Cloudflare checks the rest. */
export function readOpenApi(source: string): SchemaFacts {
  const text = source.replace(/\r\n?/g, '\n');
  if (!text.trim()) throw new Error('Choose a file or paste the schema.');
  let version: string | undefined, title: string | undefined, servers: string[], old: boolean;
  if (/^\s*\{/.test(text)) {
    let doc: Row;
    try {
      doc = JSON.parse(text);
    } catch (e) {
      throw new Error(`This is not valid JSON. ${(e as Error).message}`);
    }
    old = 'swagger' in doc;
    version = doc.openapi && String(doc.openapi);
    title = doc.info?.title;
    servers = Array.isArray(doc.servers) ? doc.servers.map((s: Row) => String(s?.url ?? '')) : [];
  } else {
    const value = (at: string, name: string) => new RegExp(`^\\s*${name}\\s*:\\s*(['"]?)(.+?)\\1\\s*(?:#.*)?$`, 'm').exec(at)?.[2];
    /** Everything below a name that is not indented, up to the next one. */
    const block = (name: string) => new RegExp(`^${name}\\s*:.*\\n((?:(?:[ \\t#-].*)?\\n)*)`, 'm').exec(`${text}\n`)?.[1] ?? '';
    old = /^['"]?swagger['"]?\s*:/m.test(text);
    version = /^['"]?openapi['"]?\s*:\s*['"]?([\d.]+)/m.exec(text)?.[1];
    title = value(block('info'), 'title');
    servers = [...block('servers').matchAll(/\burl\s*:\s*['"]?([^'"\s#}]+)/g)].map((m) => m[1]);
  }
  if (old) throw new Error('This is a Swagger 2.0 document. Cloudflare needs OpenAPI 3.0, so convert it first.');
  if (!version) throw new Error('This does not look like an OpenAPI document, because it does not name its OpenAPI version.');
  if (!/^3\./.test(version)) throw new Error(`Cloudflare needs OpenAPI 3.0. This document is written in version ${version}.`);
  const hosts = [...new Set(servers.flatMap((url) => /^https?:\/\/([^/:]+)/i.exec(url)?.[1] ?? []))];
  return {
    version, title, hosts,
    notes: [
      ...(hosts.length ? [] : ['It names no server with a full address, such as https://api.example.com, so Cloudflare may find no endpoints in it.']),
      ...(/['"]?\$ref['"]?\s*:\s*['"]?[^'"\s#]/.test(text) ? ['It refers to other files, which Cloudflare does not read. Bundle everything into one file first.'] : []),
      ...(/^3\.0/.test(version) ? [] : ['Cloudflare reads it by the rules of OpenAPI 3.0. Newer features have no effect.']),
    ],
  };
}

/* ---------- Session identifiers ---------- */

export interface Identifier {
  type: 'header' | 'cookie' | 'jwt';
  name: string;
}
export const MAX_IDENTIFIERS = 10;

const TOKEN = /^[!#$%&'*+.^_`|~\da-z-]+$/i;
/** A path of literal keys and list positions, in dots or brackets. */
const CLAIM_PATH = /^\$(\.[a-z_]\w*|\[\d+\]|\['[^'\]]+'\]|\["[^"\]]+"\])+$/i;

export function claimOf(name: string): { config: string; path: string } | null {
  const [, config, path] = /^([a-z\d-]{32,36}):(\$.*)$/.exec(name) ?? [];
  return config ? { config, path } : null;
}
/** People write "sub", and Cloudflare needs "$.sub". */
export const claimName = (config: string, path: string) => `${config}:${/^[a-z_]\w*/i.test(path) ? `$.${path}` : path}`;

/** Header names mean the same in capital letters. */
export const sameIdentifier = (a: Identifier, b: Identifier) => a.type === b.type && (a.type === 'header' ? a.name.toLowerCase() === b.name.toLowerCase() : a.name === b.name);

export function identifierProblem(id: Identifier, others: Identifier[]): string | null {
  if (id.type === 'jwt') {
    const claim = claimOf(id.name);
    if (!claim) return 'Choose a token configuration and enter a claim.';
    if (!CLAIM_PATH.test(claim.path)) return 'Enter the name of a claim, such as sub, or a path to it, such as $.user.id.';
  } else if (!id.name) return 'Name is required.';
  else if (!TOKEN.test(id.name)) return `“${id.name}” is not the name of a ${id.type}.`;
  if (id.name.length > 128) return 'The name may have at most 128 characters.';
  if (others.some((o) => sameIdentifier(o, id))) return 'This identifier is in the list already.';
  if (others.length >= MAX_IDENTIFIERS) return `Cloudflare takes at most ${MAX_IDENTIFIERS} identifiers. Remove one first.`;
  return null;
}

/* ---------- Tokens ---------- */

export interface TokenSource {
  kind: 'headers' | 'cookies';
  name: string;
}
export const MAX_SOURCES = 4;

/** Null for an expression that the form cannot show. */
export function readSource(expression: string): TokenSource | null {
  const [, kind, quoted] = /^http\.request\.(headers|cookies)\[("(?:[^"\\]|\\.)*")\]\[0\]$/.exec(expression) ?? [];
  return kind ? { kind: kind as TokenSource['kind'], name: JSON.parse(quoted) } : null;
}
/** Cloudflare compares header names in small letters. */
export const sourceText = ({ kind, name }: TokenSource) => `http.request.${kind}[${JSON.stringify(kind === 'headers' ? name.trim().toLowerCase() : name.trim())}][0]`;
export const sourceWords = (expression: string) => { const s = readSource(expression); return s ? `${s.kind === 'headers' ? 'Header' : 'Cookie'} ${s.name}` : expression; };
export const sourceProblem = ({ kind, name }: TokenSource) => (!name.trim() ? 'Enter the name of every header or cookie that can hold the token.' : TOKEN.test(name.trim()) ? null : `“${name.trim()}” is not the name of a ${kind === 'headers' ? 'header' : 'cookie'}.`);

export type Key = { kid: string; kty: string; alg: string } & Record<string, string>;
export const MAX_KEYS = 64;

const PARTS: Record<string, string[]> = { RSA: ['n', 'e'], EC: ['crv', 'x', 'y'], oct: ['k'] };
const ALGORITHMS: Record<string, string[]> = { RSA: ['RS256', 'RS384', 'RS512', 'PS256', 'PS384', 'PS512'], EC: ['ES256', 'ES384'], oct: ['HS256', 'HS384', 'HS512'] };
const CURVES: Record<string, string> = { 'P-256': 'ES256', 'P-384': 'ES384' };
/** Bytes that a shared secret needs at least. */
const SECRET: Record<string, number> = { HS256: 32, HS384: 48, HS512: 64 };
const lengthOf = (base64: string) => Math.floor((base64.length * 3) / 4);

export const keysText = (keys: Key[]) => JSON.stringify({ keys }, null, 2);
export const sameKey = (a: { kid: string; alg: string }, b: { kid: string; alg: string }) => a.kid === b.kid && a.alg === b.alg;

/**
 * Reads the verification keys of an identity provider: a JWKS, a list of keys, or one key. Only
 * what Cloudflare needs is kept. `known` are the keys that Cloudflare has already: their secret is
 * not part of its answers, and may be left out here too.
 */
export function readKeys(text: string, known: Key[] = []): { keys: Key[]; notes: string[] } {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (e) {
    throw new Error(text.trim() ? `The keys are not valid JSON. ${(e as Error).message}` : 'Paste the keys of your identity provider.');
  }
  const list = (Array.isArray(value) ? value : Array.isArray((value as Row)?.keys) ? (value as Row).keys : [value]) as Row[];
  if (!list.length || list.some((k) => k === null || typeof k !== 'object' || typeof k.kty !== 'string')) throw new Error('These are no keys. They look like {"keys": [{"kty": "RSA", "kid": "…"}]}.');
  // Identity providers publish these beside the others. They have nothing to do with signatures.
  const used = list.filter((k) => k.use !== 'enc');
  const notes: string[] = used.length < list.length ? [`${list.length - used.length === 1 ? 'A key' : `${list.length - used.length} keys`} for encryption ${list.length - used.length === 1 ? 'is' : 'are'} left out.`] : [];
  const keys = used.map((raw, i): Key => {
    const name = raw.kid ? `The key “${raw.kid}”` : `Key ${i + 1}`;
    if (!PARTS[raw.kty]) throw new Error(`${name} has the type ${raw.kty}. Cloudflare takes RSA, EC and oct.`);
    if (raw.kty !== 'oct' && raw.d) throw new Error(`${name} contains its private part (“d”). Anyone who has it can sign tokens, so paste only the public key.`);
    if (typeof raw.kid !== 'string' || !raw.kid) throw new Error(`${name} needs an ID (“kid”), the same as in the tokens.`);
    const alg = raw.alg ?? (raw.kty === 'RSA' ? 'RS256' : raw.kty === 'EC' ? CURVES[raw.crv] : undefined);
    if (!ALGORITHMS[raw.kty].includes(alg) || (raw.kty === 'EC' && CURVES[raw.crv] !== alg)) throw new Error(raw.alg || raw.crv ? `${name} uses ${[raw.alg, raw.crv].filter(Boolean).join(' with ')}, which Cloudflare does not support.` : `${name} needs its algorithm (“alg”).`);
    if (!raw.alg) notes.push(`${name} names no algorithm, so ${alg} is taken.`);
    const key: Key = { kid: raw.kid, kty: raw.kty, alg };
    for (const part of PARTS[raw.kty]) {
      if (raw[part] === undefined && part === 'k' && known.some((k) => sameKey(k, key))) continue;
      if (typeof raw[part] !== 'string' || !raw[part]) throw new Error(`${name} has no “${part}”.`);
      key[part] = raw[part].replace(/=+$/, '');
    }
    if (key.k && !/^[\w-]+$/.test(key.k)) throw new Error(`The secret of ${name.replace(/^T/, 't')} has to be written in Base64url: letters, numbers, hyphens and underscores.`);
    if (key.k && lengthOf(key.k) < SECRET[alg]) throw new Error(`The secret of ${name.replace(/^T/, 't')} is too short. ${alg} needs at least ${SECRET[alg]} bytes.`);
    if (key.n && lengthOf(key.n) < 256) throw new Error(`${name} is too short. Cloudflare takes RSA keys from 2,048 bits.`);
    return key;
  });
  const twice = keys.find((k, i) => keys.findIndex((x) => sameKey(x, k)) !== i);
  if (twice) throw new Error(`The key “${twice.kid}” is there twice.`);
  if (!keys.length) throw new Error('There is no key for signatures among these.');
  if (keys.length > MAX_KEYS) throw new Error(`Cloudflare takes at most ${MAX_KEYS} keys.`);
  return { keys, notes };
}

/* ---------- Rules for tokens ---------- */

/** What a request needs. The action of the rule applies to all others. */
export interface Policy {
  configs: string[];
  /** Every configuration has to accept a token, not only one. */
  all: boolean;
  /** Requests without any token are let through. */
  optional: boolean;
  /** Browsers ask with OPTIONS first, and send no token with it. */
  preflight: boolean;
}

export function policyText({ configs, all, optional, preflight }: Policy): string {
  const valid = (id: string) => `is_jwt_valid("${id}")`, absent = (id: string) => `not is_jwt_present("${id}")`;
  const every = all && configs.length > 1;
  const none = configs.map(absent).join(' and ');
  const text = every
    ? configs.map((id) => (optional ? `(${valid(id)} or ${absent(id)})` : valid(id))).join(' and ')
    : [...configs.map(valid), ...(optional ? [configs.length > 1 ? `(${none})` : none] : [])].join(' or ');
  return preflight ? `${every ? `(${text})` : text} or http.request.method eq "OPTIONS"` : text;
}

/** Without spaces and brackets that change nothing. */
const squash = (text: string): string => {
  const out = text.trim().replace(/\s+/g, ' ').replace(/\( | \)/g, (part) => part.trim()).replace(/\((is_jwt_(?:valid|present)\("[^"]*"\))\)/g, '$1');
  // The first bracket closes at the very end, so it goes around everything.
  let depth = 0;
  const closed = [...out].findIndex((c) => (depth += c === '(' ? 1 : c === ')' ? -1 : 0) === 0);
  return out.startsWith('(') && closed === out.length - 1 ? squash(out.slice(1, -1)) : out;
};

/** Null for an expression that the form cannot show. */
export function readPolicy(text: string): Policy | null {
  const configs = [...new Set([...text.matchAll(/is_jwt_(?:valid|present)\("([^"]+)"\)/g)].map((m) => m[1]))];
  if (!configs.length) return null;
  const yesNo = [false, true];
  for (const all of configs.length > 1 ? yesNo : [false]) for (const optional of yesNo) for (const preflight of yesNo) {
    const policy = { configs, all, optional, preflight };
    if (squash(policyText(policy)) === squash(text)) return policy;
  }
  return null;
}

export interface Selector {
  include?: { host?: string[] }[] | null;
  exclude?: { operation_ids?: string[] }[] | null;
}
export const hostsOf = (selector?: Selector | null) => [...new Set((selector?.include ?? []).flatMap((i) => i.host ?? []))];
export const excludedOf = (selector?: Selector | null) => [...new Set((selector?.exclude ?? []).flatMap((e) => e.operation_ids ?? []))];
export const selectorOf = (hosts: string[], excluded: string[]): Selector => ({ include: [{ host: hosts }], exclude: excluded.length ? [{ operation_ids: excluded }] : [] });

/** Rules that ask for a token of this configuration. */
export const rulesWith = (rules: Row[], config: string) => rules.filter((r) => String(r.expression ?? '').includes(config));

const words = new Intl.ListFormat('en-GB');
export const listed = (names: string[]) => words.format(names);

/** What stops working without this token configuration. A list that is not loaded may name it too. */
export function configWarning(config: string, rules: Row[] | undefined, sessions: Identifier[] | undefined): string {
  const users = rulesWith(rules ?? [], config), one = users.length === 1;
  const claims = (sessions ?? []).flatMap(({ type, name }) => { const claim = type === 'jwt' && claimOf(name); return claim && claim.config === config ? [claim.path] : []; });
  return [
    users.length ? `The ${one ? 'rule' : 'rules'} ${listed(users.map((r) => r.title))} ${one ? 'uses' : 'use'} it. Without it, requests with a good token may be ${users.some((r) => r.action === 'block' && r.enabled) ? 'refused' : 'logged'} as well, so change the ${one ? 'rule' : 'rules'} first.` : 'Cloudflare no longer checks tokens with it.',
    !rules && 'Token rules may use it, but their list is not loaded.',
    claims.length > 0 && `The session ${claims.length === 1 ? `identifier ${claims[0]} comes` : `identifiers ${listed(claims)} come`} from its tokens, so Cloudflare can no longer tell sessions apart by ${claims.length === 1 ? 'it' : 'them'}.`,
    !sessions && 'Session identifiers may depend on it, but their list is not loaded.',
  ].filter(Boolean).join(' ');
}
