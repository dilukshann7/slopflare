/** Client certificates: which hosts ask for one, and the rule that keeps everybody else out. */
import type { Rule } from './rules';
import { ascii } from './tunnel';

const FIELD = 'cf.tls_client_auth.cert_verified';
/** Blocks requests without a valid certificate. A certificate that was revoked still counts as valid for the first field. */
export const mtlsExpression = (hosts: string[]) => `(http.host in {${hosts.map((h) => JSON.stringify(h)).join(' ')}} and (not ${FIELD} or cf.tls_client_auth.cert_revoked))`;
export const MTLS_RULE = 'Only with a client certificate';

/** Yes, no, or it depends on something else than the host. */
type Answer = boolean | null;
/** Whether a rule fits every request to this host that comes without a certificate, none of them, or only some. */
export function fitsWithout(expression: string, host: string): Answer {
  const tokens = expression.match(/"(?:\\.|[^"\\])*"|\{[^}]*\}|&&|\|\||\^\^|[=!]=|[()!]|[^\s()"{}!=&|^]+|\S/g) ?? [], word = (...any: string[]) => any.includes(tokens[0] ?? '') && !!tokens.shift();
  const not = (a: Answer): Answer => (a === null ? null : !a), names = (text = '') => [...text.matchAll(/"([^"]+)"/g)].map(([, name]) => ascii(name));
  // The words bind in this order: not, and, xor, or.
  const or = (): Answer => { let a = xor(); while (word('or', '||')) { const b = xor(); a = a || b ? true : a === null || b === null ? null : false; } return a; };
  const xor = (): Answer => { let a = and(); while (word('xor', '^^')) { const b = and(); a = a === null || b === null ? null : a !== b; } return a; };
  const and = (): Answer => { let a = one(); while (word('and', '&&')) { const b = one(); a = a === false || b === false ? false : a && b; } return a; };
  const one = (): Answer => {
    if (word('not', '!')) return not(one());
    if (word('(')) { const a = or(); word(')'); return a; }
    const test: string[] = [];
    for (let depth = 0; tokens.length && (depth || !['and', '&&', 'or', '||', 'xor', '^^', ')'].includes(tokens[0]!)); test.push(tokens.shift()!)) depth += tokens[0] === '(' ? 1 : tokens[0] === ')' ? -1 : 0;
    const [field, op, value] = test;
    if (test.length === 1) return field === 'true' ? true : field === 'false' || /^cf\.tls_client_auth\.cert_(verified|revoked|presented)$/.test(field) ? false : null;
    // A list of the account, such as $partners, does not say here what is in it.
    if (field !== 'http.host' || test.length !== 3 || !/^["{]/.test(value)) return null;
    return ['eq', '==', 'in'].includes(op) ? names(value).includes(ascii(host)) : ['ne', '!='].includes(op) ? !names(value).includes(ascii(host)) : null;
  };
  const answer = or();
  return tokens.length ? null : answer;
}

/** What custom rules do with requests that have no certificate: `passed` means that a rule above the one that blocks can let them past it. */
export type Guard = 'blocked' | 'passed' | 'some' | 'open';
export function guardOf(rules: Rule[] | undefined, host: string): Guard {
  let passes = false, some = false;
  for (const { enabled, action, expression = '', action_parameters: how } of rules ?? []) {
    if (enabled === false) continue;
    const fits = fitsWithout(expression, host);
    // A ruleset that is run here can contain rules that skip the others too.
    if (fits !== false && (action === 'execute' || (action === 'skip' && (how?.ruleset === 'current' || how?.phase === 'current')))) passes = true;
    if (action !== 'block' || !expression.includes('cf.tls_client_auth.cert_')) continue;
    if (fits) return passes ? 'passed' : 'blocked';
    if (fits === null) some = true;
  }
  return some ? 'some' : 'open';
}

/** Why this cannot be a host that asks for certificates, or null. */
export function hostProblem(text: string, zone: string, hosts: string[]): string | null {
  const host = ascii(text), own = ascii(zone);
  if (!(host === own || host.endsWith(`.${own}`)) || !/^[a-z0-9_.-]+$/.test(host)) return `Enter a hostname of this domain, such as api.${own}.`;
  return hosts.includes(host) ? `${host} is in the list already.` : null;
}
