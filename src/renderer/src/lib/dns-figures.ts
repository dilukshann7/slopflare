/** Questions that others ask about the names of a domain. */
import type { Filter, FilterField } from './filters';
import { spaced } from './zone-names';

const text = (name: string) => ({ name, type: 'string' as const });
/** What the figures can be filtered by. */
export const DNS_FIELDS = { name: text('queryName'), type: text('queryType'), code: text('responseCode'), colo: text('coloName'), source: text('sourceIP'), server: text('destinationIP'), protocol: text('protocol'), ip: { name: 'ipVersion', type: 'uint8' as const } };

const CODES: Record<string, string> = { NOERROR: 'Answered', NXDOMAIN: 'Name does not exist', SERVFAIL: 'Failed', REFUSED: 'Refused', NOTIMP: 'Not supported', FORMERR: 'Not understood' };
export const codeName = (code: string) => CODES[code.toUpperCase()] ?? (code || 'Unknown');
export const protocolName = (id: string) => ({ udp: 'UDP', tcp: 'TCP', https: 'HTTPS', tls: 'TLS' })[id.toLowerCase()] ?? (spaced(id) || 'Unknown');

const ADDRESS = (value: string) => !/^[\da-f.:]+$/i.test(value) && 'Enter one IP address, without a range.';
export const TYPES = ['A', 'AAAA', 'HTTPS', 'CNAME', 'MX', 'TXT', 'NS', 'SOA', 'SRV', 'CAA', 'DS', 'DNSKEY', 'PTR', 'SVCB', 'TLSA', 'ANY'];
export function dnsFields(set: Filter[]): FilterField[] {
  const listed = (id: string, known: [string, string][], name = (v: string) => v): [string, string][] => [...known, ...set.filter((f) => f.field === id && !known.some(([v]) => v === f.value)).map((f): [string, string] => [f.value, name(f.value)])];
  return [
    { id: 'name', label: 'Name', ops: ['is', 'not', 'has', 'without'], placeholder: 'www.example.com', hint: 'The whole name, as it was asked for.' },
    { id: 'type', label: 'Record type', options: listed('type', TYPES.map((t) => [t, t])) },
    { id: 'code', label: 'Answer', options: listed('code', Object.entries(CODES)) },
    { id: 'colo', label: 'Data center', placeholder: 'CMB', check: (v) => !/^[A-Z]{3}$/.test(v) && 'Enter the three letters of the data center, such as CMB.' },
    { id: 'source', label: 'Asked by', placeholder: '203.0.113.7', hint: 'Mostly the address of a provider’s DNS server, not of a visitor.', check: ADDRESS },
    { id: 'server', label: 'Address of the nameserver', placeholder: '192.0.2.53', check: ADDRESS },
    { id: 'protocol', label: 'Protocol', options: listed('protocol', [['UDP', 'UDP'], ['TCP', 'TCP']], protocolName) },
    { id: 'ip', label: 'IP version', options: [['4', 'IPv4'], ['6', 'IPv6']] },
  ];
}

/** Microseconds as people read them. */
export const micros = (us: number) => (us >= 1000 ? `${new Intl.NumberFormat('en-US', { maximumFractionDigits: us < 10_000 ? 1 : 0 }).format(us / 1000)} ms` : `${Math.round(us)} µs`);
export const perSecond = (count: number, seconds: number) => { const n = count / seconds; return `${new Intl.NumberFormat('en-US', { maximumFractionDigits: n < 1 ? 3 : n < 10 ? 1 : 0 }).format(n)} per second`; };

export interface Missing { name: string; types: string[]; count: number }
/** Names that somebody asks for and nobody has, each once with all types that were asked for. */
export function missingNames(groups: { count: number; dimensions: { name: string; type: string } }[]): Missing[] {
  const found = new Map<string, Missing>();
  for (const { count, dimensions: { name, type } } of groups) {
    const one = found.get(name) ?? { name, types: [], count: 0 };
    one.count += count;
    if (type && !one.types.includes(type)) one.types.push(type);
    found.set(name, one);
  }
  return [...found.values()].sort((a, b) => b.count - a.count);
}

interface Line { name: string; values: number[] }
/** There can be more names than one answer holds. What is missing to the totals belongs to the others. */
export function withRest(lines: Line[], totals: number[]): Line[] {
  const rest = totals.map((n, i) => Math.max(0, n - lines.reduce((sum, l) => sum + l.values[i], 0))), sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
  if (sum(rest) <= sum(totals) / 100) return lines;
  const last = lines.at(-1);
  return last?.name === 'All others' || lines.length > 3 ? [...lines.slice(0, -1), { name: 'All others', values: last!.values.map((n, i) => n + rest[i]) }] : [...lines, { name: 'All others', values: rest }];
}
