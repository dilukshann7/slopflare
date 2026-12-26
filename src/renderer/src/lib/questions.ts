/** Several questions about an account or a domain in one request to Cloudflare's GraphQL API. */
import { graphql } from './api';

/** Variables that a time range gives, see lib/ranges.ts. */
const TYPES: Record<string, string> = { since: 'Time!', until: 'Time!', before: 'Time!', firstDay: 'Date!', lastDay: 'Date!' };
/** Cloudflare refuses a variable that is declared and not used. */
const usedIn = (text: string, types: Record<string, string>) => Object.keys(types).filter((name) => new RegExp(`\\$${name}\\b`).test(text));

type Parts<T> = { [K in keyof T]: string | false | null | undefined };
export type Place = { account: string } | { zone: string };

export function questionText<T>(place: Place, name: string, parts: Parts<T>, types: Record<string, string> = {}): { text: string; used: string[] } {
  const known = { ...TYPES, ...types }, [of, node, tag] = 'zone' in place ? ['zone', 'zones', 'zoneTag'] : ['account', 'accounts', 'accountTag'];
  const lines = Object.entries(parts).filter((p): p is [string, string] => !!p[1]).map(([alias, part]) => `${alias}: ${part}`).join('\n');
  const used = usedIn(lines, known);
  return { used, text: `query ${name}($${of}: string!${used.map((v) => `, $${v}: ${known[v]}`).join('')}) {\n viewer { ${node}(filter: { ${tag}: $${of} }) {\n${lines}\n} }\n}` };
}

/** Parts that are not asked for come back as an empty list. */
export async function askAbout<T extends Record<string, unknown[]>>(place: Place, name: string, parts: Parts<T>, variables: object = {}, types: Record<string, string> = {}): Promise<T> {
  const { text, used } = questionText(place, name, parts, types), values = variables as Record<string, unknown>;
  const { viewer } = await graphql<{ viewer: { accounts?: Partial<T>[]; zones?: Partial<T>[] } }>(text, { ...place, ...Object.fromEntries(used.map((v) => [v, values[v]])) });
  return { ...(Object.fromEntries(Object.keys(parts).map((alias) => [alias, []])) as unknown as T), ...(viewer.accounts ?? viewer.zones)?.[0] };
}
export const askAccount = <T extends Record<string, unknown[]>>(account: string, name: string, parts: Parts<T>, variables?: object, types?: Record<string, string>) => askAbout<T>({ account }, name, parts, variables, types);
