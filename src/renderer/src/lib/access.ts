import type { Row } from './resource';

const IP = /^((\d{1,3}\.){3}\d{1,3}|[\da-f]*:[\da-f:.]*)(\/\d+)?$/i;

/** One line per rule: an address, @domain, IP range, "everyone" or "any service token". */
export function toRules(entries: string[]): Row[] {
  return entries.map((entry) => {
    if (/^everyone$/i.test(entry)) return { everyone: {} };
    if (/^any service token$/i.test(entry)) return { any_valid_service_token: {} };
    if (/^@[^@\s]+\.[^@\s]+$/.test(entry)) return { email_domain: { domain: entry.slice(1) } };
    if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(entry)) return { email: { email: entry } };
    if (IP.test(entry)) return { ip: { ip: entry.includes('/') ? entry : `${entry}/${entry.includes(':') ? 128 : 32}` } };
    throw new Error(`"${entry}" is not an email address, @domain, IP range, "everyone" or "any service token".`);
  });
}

/** Null if a rule uses something else, such as an identity provider group. */
export function fromRules(rules: Row[]): string | null {
  const out = rules.map((r) => {
    if (Object.keys(r).length !== 1) return null;
    if (r.everyone) return 'everyone';
    if (r.any_valid_service_token) return 'any service token';
    return r.email_domain ? `@${r.email_domain.domain}` : (r.email?.email ?? r.ip?.ip ?? null);
  });
  return out.includes(null) ? null : out.join('\n');
}

const slug = (name: unknown) => String(name).replace(/\s+/g, '-');

/**
 * Load balancer origins, one per line: an address, or a name and an address. The form does not show
 * port, weight, headers and whether a server is off, so every line takes them from the origin that it was.
 */
export function toOrigins(entries: string[], old: unknown): Row[] {
  const before = (old as Row[] | undefined) ?? [], left = new Set(before);
  const rows = entries.map((entry) => {
    const parts = entry.split(/\s+/), address = parts.pop()!;
    return { address, name: parts.join('-') || address, was: undefined as Row | undefined };
  });
  const named = (o: Row, name: string) => o.name === name || slug(o.name) === name;
  // Each step runs for all lines before the next one, so that a sure match is never taken away by a guess.
  const steps: ((o: Row, line: { address: string; name: string }, at: number) => boolean)[] = [
    (o, l) => o.address === l.address && named(o, l.name),
    (o, l) => o.address === l.address && !rows.some((r) => named(o, r.name)),
    (o, l) => o.address === l.address,
    (o, l) => named(o, l.name),
    // Without names, only the place in the list says which server got another address.
    (o, l, at) => entries.length === before.length && o === before[at] && o.name === o.address && l.name === l.address,
  ];
  for (const fits of steps) {
    rows.forEach((line, at) => {
      line.was ??= [...left].find((o) => fits(o, line, at));
      if (line.was) left.delete(line.was);
    });
  }
  return rows.map(({ address, name, was }) => ({ enabled: true, ...was, name: was && slug(was.name) === name ? was.name : name, address }));
}

/** Null if two servers would look the same, or if a name would be read as two lines. */
export function fromOrigins(origins: Row[]): string | null {
  const out = origins.map((o) => (!o.name || o.name === o.address ? o.address : `${slug(o.name)} ${o.address}`));
  return new Set(out).size < out.length || out.some((line) => line.includes(',')) ? null : out.join('\n');
}
