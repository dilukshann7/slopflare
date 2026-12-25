import { isPrivateHost } from './scan.ts';
import { ascii } from './tunnel.ts';
import type { Row } from './resource.ts';

/* ---------- What was typed ---------- */

export type Target = { kind: 'domain' | 'ip4' | 'ip6' | 'asn'; /** As it is sent, and as it stands in the address of the page. */ value: string };

const LABEL = '[a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9])?';
const DOMAIN = new RegExp(`^(${LABEL}\\.)+[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$`);
const IP4 = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;

/** Understands a domain, an IP address or an AS number, also inside a web address. */
export function readTarget(text: string): Target | { problem: string } {
  const typed = text.trim();
  if (!typed) return { problem: 'Enter a domain, an IP address or an AS number.' };
  const number = typed.match(/^(?:asn?\s*)?(\d{1,10})$/i);
  if (number) return Number(number[1]) > 0 && Number(number[1]) < 2 ** 32 ? { kind: 'asn', value: `AS${Number(number[1])}` } : { problem: 'AS numbers go from 1 to 4294967295.' };
  if (/^[\da-f.:]+\/\d{1,3}$/i.test(typed)) return { problem: 'This is a range. Enter one address of it.' };
  const bare = /^[\da-f:.]*:[\da-f:.]*:[\da-f:.]*$/i.test(typed) ? `[${typed}]` : typed;
  const full = /^[a-z][a-z\d+.-]*:\/\//i.test(bare) ? bare : `https://${bare}`;
  const problem = 'This is not a domain, an IP address or an AS number.';
  if (/[\s@]/.test(typed) || !URL.canParse(full)) return { problem };
  const host = new URL(full).hostname;
  if (host.startsWith('[')) return isPrivateHost(host) ? { problem: PRIVATE } : { kind: 'ip6', value: host.slice(1, -1) };
  // Browsers also read 1.2.3 as an address.
  if (IP4.test(host)) return !typed.includes(host) ? { problem } : isPrivateHost(host) ? { problem: PRIVATE } : { kind: 'ip4', value: host };
  const name = ascii(host);
  if (/^(localhost|[^.]+)$|\.(local|localhost|internal|lan|home\.arpa)$/.test(name)) return { problem: name.includes('.') ? 'This name exists only inside a network, so Cloudflare knows nothing about it.' : problem };
  return name.length <= 253 && DOMAIN.test(name) ? { kind: 'domain', value: name } : { problem };
}

const PRIVATE = 'This address belongs to private networks. Many networks use it, so there is nothing to look up.';

/* ---------- Domains ---------- */

const list = (value: unknown): Row[] => (Array.isArray(value) ? value.filter((v) => v && typeof v === 'object') : []);
const words = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && !!v) : []);
const names = (value: unknown) => [...new Set(list(value).map((c) => c.name).filter((n): n is string => typeof n === 'string' && !!n))];
const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : undefined);
const number = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);

export interface DomainFacts {
  risks: string[];
  categories: string[];
  /** The domain above this name that some of it comes from. */
  from?: string;
  score?: number;
  rank?: number;
  pointsTo: string[];
  application?: string;
}

export function readDomain(answer: unknown): DomainFacts {
  const d = (answer ?? {}) as Row;
  const malware = text(d.additional_information?.suspected_malware_family);
  const risks = [...new Set([...names(d.risk_types), ...names(d.inherited_risk_types), ...(malware ? [`Suspected malware: ${malware}`] : [])])], categories = [...new Set([...names(d.content_categories), ...names(d.inherited_content_categories)])];
  const inherited = names(d.inherited_risk_types).length + names(d.inherited_content_categories).length > 0;
  return {
    risks, categories: categories.filter((c) => !risks.includes(c)), from: inherited ? text(d.inherited_from) : undefined, score: number(d.risk_score), rank: number(d.popularity_rank) || undefined,
    pointsTo: words(list(d.resolves_to_refs).map((r) => r.value)), application: text(d.application?.name),
  };
}

/** Cloudflare does not say from which score on it sees a risk. In the upper half of its scale, "no risk known" would say too much. */
export const verdictOf = (risks: string[], score = 0) => (risks.length ? 'malicious' : score > 0.5 ? 'none' : 'clean');

export interface Whois {
  found: boolean;
  registrar?: string;
  owner?: string;
  country?: string;
  created?: string;
  updated?: string;
  expires?: string;
  nameservers: string[];
  states: string[];
  dnssec?: boolean;
}

/** The codes that registries use, as icann.org/epp explains them. */
const STATES: [RegExp, string][] = [
  [/^(client|server)transferprohibited$/, 'Cannot be moved to another registrar'],
  [/^(client|server)deleteprohibited$/, 'Cannot be deleted'],
  [/^(client|server)updateprohibited$/, 'Cannot be changed'],
  [/^(client|server)renewprohibited$/, 'Cannot be renewed'],
  [/^(client|server)hold$/, 'Switched off'],
  [/^inactive$/, 'Has no nameservers'],
  [/^pendingtransfer$/, 'Is being moved to another registrar'],
  [/^redemptionperiod$/, 'Deleted, and can still be restored'],
  [/^pendingdelete$/, 'Will be free again soon'],
  [/^(ok|active)$/, 'Active'],
];

/** Registries write a state as "clientHold", "client hold" or with a link behind it. */
export function stateText(code: string): string {
  const id = code.replace(/\s*\(?https?:.*$/i, '').trim();
  return STATES.find(([known]) => known.test(id.toLowerCase().replace(/[^a-z]/g, '')))?.[1] ?? id;
}

/** Names behind which nobody can be recognized. */
const HIDDEN = /redacted|privacy|not disclosed|data protected|withheld/i;

export function readWhois(answer: unknown): Whois {
  const w = (answer ?? {}) as Row;
  const owner = text(w.registrant_org) ?? text(w.registrant_name) ?? text(w.registrant);
  const date = (name: string) => [w[name], w[`${name}_raw`]].map(text).find((d) => d && !Number.isNaN(Date.parse(d)));
  return {
    found: w.found !== false, registrar: text(w.registrar) ?? text(w.registrar_name), owner: owner && HIDDEN.test(owner) ? 'Not public' : owner, country: text(w.registrant_country)?.toUpperCase(),
    created: date('created_date'), updated: date('updated_date'), expires: date('expiration_date'),
    nameservers: [...new Set(words(w.nameservers).map((n) => n.toLowerCase().replace(/\.$/, '')))], states: [...new Set(words(w.status).map(stateText).filter(Boolean))], dnssec: typeof w.dnssec === 'boolean' ? w.dnssec : undefined,
  };
}

/** Endings of two parts below which domains are registered, such as co.uk. Only the most common ones. */
const ENDING = /^(co|com|net|org|gov|ac|edu)\.[a-z]{2}$/;
/** The name one level up, if it can be a whole domain. */
export function parentOf(domain: string): string | undefined {
  const above = domain.slice(domain.indexOf('.') + 1);
  return above.includes('.') && !ENDING.test(above) ? above : undefined;
}

export interface Period {
  categories: string[];
  from?: string;
  /** Empty while it is still true. */
  to?: string;
}

/** The newest first. */
export const readHistory = (answer: unknown): Period[] =>
  (Array.isArray(answer) ? list(answer) : list([answer])).flatMap((d) => list(d.categorizations)).map((c) => ({ categories: names(c.categories), from: text(c.start), to: text(c.end) }))
    .filter((p) => p.categories.length).sort((a, b) => (b.from ?? '').localeCompare(a.from ?? ''));

/* ---------- IP addresses and networks ---------- */

export interface Network {
  asn?: string;
  name?: string;
  country?: string;
  kind?: string;
}

const KINDS: Record<string, string> = { hosting_provider: 'Hosting provider', isp: 'Internet provider', organization: 'Organization' };

function network(row: Row, asn: unknown): Network {
  const digits = String(asn ?? '').match(/^(?:AS)?(\d+)$/i)?.[1], kind = text(row.type);
  return { asn: digits && `AS${digits}`, name: text(row.description), country: text(row.country)?.toUpperCase(), kind: kind && (KINDS[kind] ?? kind) };
}

export interface IpFacts {
  network?: Network;
  risks: string[];
  /** Names that the owner of the address gave it. */
  names: string[];
}

export function readIp(answer: unknown): IpFacts {
  const row = (Array.isArray(answer) ? list(answer)[0] : (answer as Row | null)) ?? {}, owner = row.belongs_to_ref;
  return { network: owner && typeof owner === 'object' ? network(owner, owner.value) : undefined, risks: names(row.risk_types), names: words(row.ptr_lookup?.ptr_domains) };
}

/** The schema promises only the number, the documentation shows an object. */
export const readAsn = (answer: unknown): Network => (answer && typeof answer === 'object' ? network(answer as Row, (answer as Row).asn) : network({}, answer));

export interface Subnets {
  count?: number;
  addresses?: number;
  list: string[];
}

export function readSubnets(answer: unknown): Subnets {
  const s = (answer ?? {}) as Row, found = words(s.subnets);
  return { count: number(s.count) ?? found.length, addresses: number(s.ip_count_total), list: found };
}

export interface Hostname {
  name: string;
  first?: string;
  last?: string;
}

export const readHostnames = (answer: unknown): Hostname[] =>
  list((answer as Row | null)?.reverse_records).flatMap((r) => { const name = text(r.hostname); return name ? [{ name: name.replace(/\.$/, ''), first: text(r.first_seen), last: text(r.last_seen) }] : []; });
