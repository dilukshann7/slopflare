/** The overview of Zero Trust: what came in and what was kept out, and what somebody should look at. */
import type { App } from './access-apps';
import { idle, seated } from './access-figures';
import { stateOf, type Names } from './access-rules';
import { figures } from './data-metrics';
import { ago } from './format';
import type { Range } from './ranges';
import type { Row } from './resource';

type Slot<K extends string, V> = { count: number; dimensions: { slot: string } & Record<K, V> };
export interface Traffic {
  dns: Slot<'resolverDecision', number>[];
  web: Slot<'action', string>[];
  network: Slot<'action', string>[];
  devices: { uniq: { deviceIdsExact: number } }[];
}
/** What Gateway saw. All of these datasets are in beta at Cloudflare, so they are asked for apart from the sign-ins. */
export async function loadTraffic(account: string, range: Range): Promise<Traffic & { range: Range }> {
  const { since, until, field } = range, now = 'datetime_geq: $since, datetime_leq: $until';
  const data = await figures<Traffic>(account, `query ZeroTrustTraffic($account: string!, $since: Time!, $until: Time!) {
    viewer { accounts(filter: { accountTag: $account }) {
      dns: gatewayResolverQueriesAdaptiveGroups(limit: 10000, filter: { ${now} }) { count dimensions { slot: ${field} resolverDecision } }
      web: gatewayL7RequestsAdaptiveGroups(limit: 10000, filter: { ${now} }) { count dimensions { slot: ${field} action } }
      network: gatewayL4SessionsAdaptiveGroups(limit: 10000, filter: { ${now} }) { count dimensions { slot: ${field} action } }
      devices: warpDeviceAdaptiveGroups(limit: 1, filter: { ${now} }) { uniq { deviceIdsExact } }
    } }
  }`, { since, until });
  return { range, dns: [], web: [], network: [], devices: [], ...data };
}
/** By name, by category, one of the categories that are always blocked, or by a rule. */
const BLOCKED = new Set([2, 3, 6, 9]);
export const dnsBlocked = (g: Traffic['dns'][number]) => BLOCKED.has(Number(g.dimensions.resolverDecision));
export const webBlocked = (g: { dimensions: { action: string } }) => /^block/i.test(g.dimensions.action);

export interface Todo {
  level: 'bad' | 'warn';
  title: string;
  text: string;
  to: string[];
}
const DAY = 86_400_000;
const several = (n: number, one: string, many: string) => (n === 1 ? one : `${n.toLocaleString('en-US')} ${many}`);

/** What somebody should look at, the worst first. Lists that are missing were not loaded, and nothing is said about them. Without the applications, the most important is not known. */
export function todos({ apps, names, tokens, people }: { apps?: Row[] | null; names: Names; tokens?: Row[]; people?: Row[] }, now = Date.now()): Todo[] {
  const out: Todo[] = [], unsure: App[] = [];
  for (const app of (apps ?? []) as App[]) {
    if (app.type === 'bookmark') continue;
    const state = stateOf(app.policies, names), name = app.name || app.domain || app.id, to = ['access', 'apps', app.id, 'policies'];
    if (state === 'public') out.push({ level: 'bad', title: `${name} is public`, text: 'A policy lets everybody in without signing in. That is right for a website, and wrong for anything else.', to });
    if (state === 'anybody') out.push({ level: 'bad', title: `Anybody can sign in to ${name}`, text: 'A policy lets everybody in who can sign in, whoever they are.', to });
    if (state === 'loose') out.push({ level: 'warn', title: `${name} is open to people whom nobody chose`, text: 'A policy names a country, a public login or a public mail service, and no people.', to });
    if (state === 'closed') out.push({ level: 'warn', title: `Nobody can open ${name}`, text: 'It has no policy that lets anybody in.', to });
    if (state === 'unknown') unsure.push(app);
  }
  if (apps === null) out.push({ level: 'warn', title: 'Your applications could not be checked', text: 'Slopflare could not read them, so it is not known who can open them.', to: ['access', 'apps'] });
  if (unsure.length) out.push({ level: 'warn', title: `It is not known who can open ${several(unsure.length, unsure[0].name || unsure[0].domain || unsure[0].id, 'applications')}`, text: 'Slopflare could not read a group, a login method, a device check or a rule in the policies. Anybody could get in.', to: ['access', 'apps', ...(unsure.length === 1 ? [unsure[0].id, 'policies'] : [])] });
  const live = (tokens ?? []).filter((t) => t.enabled !== false);
  for (const t of (tokens ?? []).filter((x) => x.leak_reported_at)) out.push({ level: 'bad', title: `The secret of ${t.name} was found in public`, text: 'Cloudflare switched the token off. Make a new secret for it.', to: ['access', 'service-tokens'] });
  for (const t of live) {
    const end = Date.parse(t.expires_at ?? '');
    if (end > now && end - now < 30 * DAY) out.push({ level: 'warn', title: `The service token ${t.name} ends ${ago(t.expires_at, now)}`, text: 'Programs that use it are locked out then.', to: ['access', 'service-tokens'] });
  }
  const unused = idle(seated(people ?? []), 90, now).length;
  if (unused) out.push({ level: 'warn', title: several(unused, 'One person with a seat has not signed in for 90 days', 'people with a seat have not signed in for 90 days'), text: 'There is no registered device either. Seats count for your bill, and you can free them.', to: ['access', 'users'] });
  return out.sort((a, b) => (a.level === b.level ? 0 : a.level === 'bad' ? -1 : 1));
}
