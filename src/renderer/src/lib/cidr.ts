/** Ranges of IP addresses: which one holds another, and what is left of one without another. */
export interface Block { v6: boolean; start: bigint; bits: number }

const width = (v6: boolean) => (v6 ? 128 : 32), size = ({ v6, bits }: Block) => 1n << BigInt(width(v6) - bits), end = (b: Block) => b.start + size(b);

function four(text: string): bigint | null {
  const parts = text.split('.');
  if (parts.length !== 4 || parts.some((p) => !/^\d{1,3}$/.test(p) || Number(p) > 255)) return null;
  return parts.reduce((n, p) => n * 256n + BigInt(p), 0n);
}
function six(text: string): bigint | null {
  const last = text.slice(text.lastIndexOf(':') + 1), v4 = last.includes('.') ? four(last) : undefined;
  if (v4 === null) return null;
  const all = v4 === undefined ? text : `${text.slice(0, -last.length)}${(v4 >> 16n).toString(16)}:${(v4 & 65535n).toString(16)}`, halves = all.split('::');
  if (halves.length > 2) return null;
  const [a, b] = halves.map((h) => (h ? h.split(':') : [])), missing = 8 - a.length - (b?.length ?? 0);
  if (b ? missing < 1 : missing !== 0) return null;
  const groups = [...a, ...Array<string>(b ? missing : 0).fill('0'), ...(b ?? [])];
  return groups.every((g) => /^[\da-f]{1,4}$/i.test(g)) ? groups.reduce((n, g) => n * 65536n + BigInt(`0x${g}`), 0n) : null;
}
/** Null if the text is neither an address nor a range. Bits behind the size of the range are dropped. */
export function block(text: string): Block | null {
  const [address, given, more] = text.trim().split('/'), v6 = address.includes(':'), start = v6 ? six(address) : four(address), bits = given === undefined ? width(v6) : /^\d{1,3}$/.test(given) ? Number(given) : NaN;
  if (start === null || more !== undefined || !(bits <= width(v6))) return null;
  const free = BigInt(width(v6) - bits);
  return { v6, bits, start: (start >> free) << free };
}
export function toText({ v6, start, bits }: Block): string {
  if (!v6) return `${[24n, 16n, 8n, 0n].map((n) => (start >> n) & 255n).join('.')}/${bits}`;
  const text = Array.from({ length: 8 }, (_, i) => ((start >> BigInt(112 - 16 * i)) & 65535n).toString(16)).join(':');
  // The longest row of zeros is left out, as everybody writes it.
  const zeros = [...text.matchAll(/(?:^|:)0(?::0)+(?=:|$)/g)].sort((a, b) => b[0].length - a[0].length)[0];
  return `${zeros ? `${text.slice(0, zeros.index)}::${text.slice(zeros.index + zeros[0].length).replace(/^:/, '')}` : text}/${bits}`;
}
/** Whether a range has bits behind its size, as 10.0.0.1/8 does. Cloudflare takes only 10.0.0.0/8. */
export const tidy = (text: string) => { const b = block(text); return b && toText(b); };
export const holds = (a: Block, b: Block) => a.v6 === b.v6 && a.start <= b.start && end(a) >= end(b);
export const meet = (a: Block, b: Block) => a.v6 === b.v6 && a.start < end(b) && b.start < end(a);
/** What is left of a range without another one inside of it, as few ranges as possible. */
export function without(a: Block, hole: Block): Block[] {
  if (!meet(a, hole)) return [a];
  if (holds(hole, a)) return [];
  const half = a.bits + 1, low = { ...a, bits: half }, high = { ...low, start: a.start + size(low) };
  return [...without(low, hole), ...without(high, hole)];
}
