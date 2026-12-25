/** The same change for many DNS records: what it does to each of them, and which are left out. */
import { changeOf, formError, fromRecord, hasPriority, identity, oneLine, PROXIABLE, shortName, SIMPLE, STRUCTURED } from './dns';
import { ttl } from './format';
import { ascii } from './tunnel';
import type { DnsRecord } from './types';

export const TTLS = [1, 60, 120, 300, 600, 900, 1800, 3600, 7200, 18_000, 43_200, 86_400];

export type Deed = { kind: 'delete' } | { kind: 'proxy'; on: boolean } | { kind: 'ttl'; ttl: number } | { kind: 'replace'; from: string; to: string };

export interface Change {
  record: DnsRecord;
  /** What is sent besides the ID. Everything else stays as it is at Cloudflare. */
  patch: Record<string, unknown>;
  before: string;
  /** Empty if the record is deleted. */
  after: string;
}

export interface ManyPlan {
  changes: Change[];
  left: { record: DnsRecord; why: string }[];
  /** Records that are like this already. */
  same: number;
  /** Names with several addresses, of which only some would be proxied afterwards. */
  mixed: string[];
}

const ADDRESS = new Set(['A', 'AAAA']);

/* ---------- Records that belong to something else ---------- */

export interface Owners {
  /** Hostnames of Workers, and the name of the Worker. */
  workers: Map<string, string>;
  /** What email routing needs, while it is on. */
  mail: { type?: string; name?: string; content?: string }[];
}

const plain = (value = '') => value.replace(/"/g, '').trim().replace(/\.$/, '').toLowerCase();

/** Why a record cannot be changed together with others, if Cloudflare or this app would refuse that. */
export function ownerOf(r: DnsRecord, { workers, mail }: Owners, zone: string): string | undefined {
  const name = r.name.toLowerCase(), worker = PROXIABLE.has(r.type) && workers.get(name);
  if (worker) return `It belongs to the Worker ${worker}. Change the custom domain there.`;
  if (/\.cfargotunnel\.com\.?$/i.test(r.content ?? '')) return 'It leads to a tunnel. Change it on the page of the tunnel.';
  const own = ascii(zone);
  if (mail.some((m) => m.type === r.type && plain(m.content) === plain(r.content) && (m.name === '@' ? own : ascii(m.name ?? own)) === name)) return 'Email routing needs it, and Cloudflare locks it.';
  // Cloudflare's description of records does not say how it marks those that it manages itself. Taking its hints can only leave out more.
  if (r.locked === true || r.meta?.read_only === true) return 'Cloudflare manages it.';
}

/* ---------- Replacing a text ---------- */

const WORD = /[\p{L}\p{N}_-]/u;
/** A whole IPv6 address. One that ends with a colon is meant as the start of others. */
const isIPv6 = (text: string) => /^[0-9a-f:]*[0-9a-f]$/i.test(text) && (text.includes('::') || text.split(':').length === 8);
/** The end of a word that stands before an address without a space, such as "ip6:" in SPF. */
const LABEL = /[g-z][a-z0-9]*:$/i;

/** Replaces a text where it is a word of its own, so that 203.0.113.1 is not found in 203.0.113.10, nor 2001:db8::1 in 2001:db8::1:5. `inside` counts where it is only a part of a word. */
export function swap(value: string, from: string, to: string, exact: boolean): { value: string; found: number; inside: number } {
  const text = exact ? value : value.toLowerCase(), wanted = exact ? from : from.toLowerCase();
  let out = '', found = 0, inside = 0, last = 0;
  // Some letters are longer in lower case. Then nothing would be in its place any more.
  if (!wanted || text.length !== value.length) return { value, found, inside };
  const address = isIPv6(wanted.replace(/^ip6:/i, ''));
  for (let at = text.indexOf(wanted); at >= 0; at = text.indexOf(wanted, at)) {
    const end = at + wanted.length;
    const longer = address && (/[0-9a-f:]$/i.test(text.slice(0, at).replace(LABEL, ' ')) || /^[0-9a-f:]/i.test(text.slice(end)));
    if (longer || (WORD.test(wanted[0]) && at > 0 && WORD.test(text[at - 1])) || (WORD.test(wanted.at(-1)!) && end < text.length && WORD.test(text[end]))) {
      inside++;
      at++;
      continue;
    }
    out += value.slice(last, at) + to;
    last = at = end;
    found++;
  }
  return { value: out + value.slice(last), found, inside };
}

const isAddress = (text: string) => /^\d{1,3}(\.\d{1,3}){3}$/.test(text) || text.includes(':');

/** A record with another text in its value, or why that does not work. Undefined if the text is not in it. */
function replaced(r: DnsRecord, { from, to }: { from: string; to: string }, zone: string): Omit<Change, 'record'> | string | undefined {
  const value = oneLine(r), whole = swap(value, from, to, r.type === 'TXT');
  // Long texts come in parts, each in quotes. Cloudflare cuts them at any place, also in the middle of an address.
  const joined = r.type === 'TXT' ? swap(value.replace(/"\s+"/g, ''), from, to, true) : whole;
  if (joined.found !== whole.found || (whole.found && joined.inside !== whole.inside)) return 'The text lies over two parts of its value. Edit this record on its own.';
  if (!whole.found) return joined.inside ? `“${from}” is only a part of a longer word in it.` : undefined;
  const form = fromRecord(r, zone);
  if (SIMPLE[r.type]) form.content = whole.value;
  else if (STRUCTURED[r.type] && r.data) {
    let found = 0;
    for (const field of STRUCTURED[r.type]) {
      if (field.type === 'number') continue;
      const next = swap(form.data[field.key] ?? '', from, to, false);
      form.data[field.key] = next.value;
      found += next.found;
    }
    if (!found) return 'Numbers such as priority, weight and port are not replaced. Edit this record on its own.';
  } else return `The value of ${r.type} records can only be changed with the API explorer.`;
  if (formError(form)) return r.type === 'A' || r.type === 'AAAA' ? `The result would be no IPv${r.type === 'A' ? 4 : 6} address.` : 'The result would not be complete.';
  if (['CNAME', 'MX', 'NS'].includes(r.type) && isAddress(form.content.trim())) return `${r.type} records need a name and not an address.`;
  const patch = changeOf(r, form, zone);
  // The new text can be the old one.
  if (!patch) return undefined;
  return { patch, before: value, after: patch.data ? oneLine({ ...r, data: patch.data as DnsRecord['data'] }) : form.content.trim() };
}

/* ---------- The plan ---------- */

const proxyWord = (on?: boolean) => (on ? 'Proxied' : 'DNS only');

export function planMany(deed: Deed, picked: DnsRecord[], all: DnsRecord[], owners: Owners, zone: string): ManyPlan {
  const out: ManyPlan = { changes: [], left: [], same: 0, mixed: [] };
  const known = new Set(all.map((r) => identity(r.type, r.name, oneLine(r))));
  for (const record of picked) {
    const leave = (why: string) => void out.left.push({ record, why });
    const change = (patch: Change['patch'], before: string, after: string) => void out.changes.push({ record, patch, before, after });
    const why = ownerOf(record, owners, zone);
    if (why) leave(why);
    else if (deed.kind === 'delete') change({}, oneLine(record), '');
    else if (deed.kind === 'proxy') {
      if (!PROXIABLE.has(record.type)) leave(`${record.type} records cannot be proxied.`);
      else if (!!record.proxied === deed.on) out.same++;
      else if (!record.proxiable) leave('Cloudflare cannot proxy this record.');
      else change({ proxied: deed.on }, proxyWord(record.proxied), proxyWord(deed.on));
    } else if (deed.kind === 'ttl') {
      if (record.proxied) leave('Proxied records always have an automatic TTL.');
      else if (record.ttl === deed.ttl) out.same++;
      else change({ ttl: deed.ttl }, ttl(record.ttl), ttl(deed.ttl));
    } else {
      const next = replaced(record, deed, zone);
      if (next === undefined) out.same++;
      else if (typeof next === 'string') leave(next);
      else {
        const old = identity(record.type, record.name, next.before), id = identity(record.type, record.name, next.after);
        if (id !== old && known.has(id)) leave('Another record is like this already.');
        else {
          known.delete(old);
          known.add(id);
          change(next.patch, next.before, next.after);
        }
      }
    }
  }
  if (deed.kind === 'proxy') {
    const changed = new Set(out.changes.map((c) => c.record.id)), sides = new Map<string, Set<boolean>>();
    for (const r of all) if (ADDRESS.has(r.type)) sides.set(r.name, (sides.get(r.name) ?? new Set()).add(changed.has(r.id) ? deed.on : !!r.proxied));
    out.mixed = [...new Set(out.changes.map((c) => c.record.name))].filter((name) => sides.get(name)?.size === 2);
  }
  return out;
}

/** So many records can be in one batch: https://developers.cloudflare.com/dns/manage-dns-records/how-to/batch-record-changes/#availability-and-limits */
export const batchLimit = (plan: string) => (/^(pro|business|enterprise)\b/i.test(plan) ? 3500 : 200);

export function bodies(changes: Change[], deed: Deed, size: number): Record<string, unknown>[] {
  const items = changes.map(({ record: { id }, patch }) => ({ id, ...patch }));
  return Array.from({ length: Math.ceil(items.length / size) }, (_, i) => ({ [deed.kind === 'delete' ? 'deletes' : 'patches']: items.slice(i * size, (i + 1) * size) }));
}

const state = (r: DnsRecord) => JSON.stringify([r.type, r.name, r.content, r.data, r.ttl, !!r.proxied, r.priority]);

/** Records that are not any more as they were shown, or are gone. */
export function changedMeanwhile(shown: DnsRecord[], now: DnsRecord[]): DnsRecord[] {
  const byId = new Map(now.map((r) => [r.id, r]));
  return shown.filter((r) => { const next = byId.get(r.id); return !next || state(next) !== state(r); });
}

export const labelOf = (r: DnsRecord, zone: string) => `${r.type} ${shortName(r.name, zone)}`;
export const priorityOf = (r: DnsRecord) => (hasPriority(r.type) && r.priority !== undefined ? `${r.priority} ` : '');
