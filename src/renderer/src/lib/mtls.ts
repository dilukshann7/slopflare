/** Client certificates: which hosts ask for one, and the rule that keeps everybody else out. */
import type { Rule } from './rules';
import { ascii } from './tunnel';

const FIELD = 'cf.tls_client_auth.cert_verified';
/** Blocks requests without a valid certificate. A certificate that was revoked still counts as valid for the first field. */
export const mtlsExpression = (hosts: string[]) => `(http.host in {${hosts.map((h) => JSON.stringify(h)).join(' ')}} and (not ${FIELD} or cf.tls_client_auth.cert_revoked))`;
export const MTLS_RULE = 'Only with a client certificate';

/** Hosts that rules already protect. A rule without hostnames protects all of them. */
export function guardedHosts(rules: Rule[] | undefined, hosts: string[]): Set<string> {
  const mine = (rules ?? []).filter((r) => r.enabled !== false && r.action === 'block' && String(r.expression).includes(FIELD));
  return new Set(hosts.filter((host) => mine.some(({ expression = '' }) => { const named = [...expression.matchAll(/"([^"]+)"/g)].map(([, name]) => ascii(name)); return !/http\.host/.test(expression) || named.includes(ascii(host)); })));
}

/** Why this cannot be a host that asks for certificates, or null. */
export function hostProblem(text: string, zone: string, hosts: string[]): string | null {
  const host = ascii(text), own = ascii(zone);
  if (!(host === own || host.endsWith(`.${own}`)) || !/^[a-z0-9_.-]+$/.test(host)) return `Enter a hostname of this domain, such as api.${own}.`;
  return hosts.includes(host) ? `${host} is in the list already.` : null;
}
