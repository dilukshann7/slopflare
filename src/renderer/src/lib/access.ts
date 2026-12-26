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
