/** Cloudflare Access in front of Workers and of the previews of a Pages project. */
import { fromRules, toRules } from './access';
import { lines } from './format';
import type { Row } from './resource';

/** What an Access application protects. Cloudflare knows a Worker by its tag, so a new route or domain is covered too. */
export type Place = { type: 'worker' | 'preview_worker'; worker_id: string } | { type: 'all_workers' | 'all_preview_workers' } | { type: 'public'; uri: string };

export interface Policy {
  id?: string;
  name?: string;
  decision: string;
  include?: Row[] | null;
  exclude?: Row[] | null;
  require?: Row[] | null;
  reusable?: boolean;
  [key: string]: unknown;
}
export interface AccessApp {
  id: string;
  name?: string;
  type?: string;
  domain?: string;
  destinations?: (Row & { type?: string })[] | null;
  self_hosted_domains?: string[] | null;
  policies?: Policy[] | null;
}

const bare = (uri: unknown) => String(uri ?? '').toLowerCase().replace(/^https?:\/\//, '').replace(/\/\*?$/, '');
/** Older applications name their addresses in other fields. */
const destinations = (app: AccessApp): Row[] => (app.destinations?.length ? app.destinations : (app.self_hosted_domains?.length ? app.self_hosted_domains : [app.domain]).filter(Boolean).map((uri) => ({ type: 'public', uri })));
const isPlace = (d: Row, place: Place) => (d.type ?? 'public') === place.type && ('worker_id' in place ? d.worker_id === place.worker_id : 'uri' in place ? bare(d.uri) === bare(place.uri) : true);

export const appAt = (apps: AccessApp[], place: Place) => apps.find((app) => destinations(app).some((d) => isPlace(d, place)));
/** Whether the application protects something else as well, so that it cannot be deleted for this place alone. */
export const isShared = (app: AccessApp) => destinations(app).length > 1;

/**
 * Applications for single addresses, such as app.example.com or *.example.com. They count before a rule for the Worker.
 * Routes count as hosts too: *.example.com/* is every subdomain, *example.com/* these and the name itself.
 */
export function appsForHosts(apps: AccessApp[], hosts: string[]): { app: AccessApp; uri: string }[] {
  const covers = (uri: string, host: string) => {
    const name = uri.split('/')[0], below = host.startsWith('*') ? `.${host.replace(/^\*\.?/, '')}` : null;
    return name === host || (name.startsWith('*.') && host.endsWith(name.slice(1))) || (!!below && (name.endsWith(below) || (!host.startsWith('*.') && name === below.slice(1))));
  };
  return apps.flatMap((app) => destinations(app).filter((d) => (d.type ?? 'public') === 'public' && d.uri && hosts.some((h) => covers(bare(d.uri), bare(h).split('/')[0]))).map((d) => ({ app, uri: bare(d.uri) })));
}

export type SignIn =
  /** Everyone gets in without signing in, although a rule for all Workers says otherwise. */
  | { kind: 'open' }
  /** `lines` is what the form shows, and missing if the rule needs the page of Access. */
  | { kind: 'limited'; who: string; lines?: string; members?: boolean; policy?: Policy }
  /** The application has no rule, so nobody gets in. */
  | { kind: 'closed' };

const isMember = (rule: Row) => Object.keys(rule).length === 1 && !!rule.cloudflare_account_member;

/** Says in words who gets in. */
export function readSignIn(app: AccessApp): SignIn {
  const policies = app.policies ?? [];
  const everyone = policies.length === 1 && policies[0].decision === 'bypass' && !!policies[0].include?.some((r) => r.everyone);
  if (everyone) return { kind: 'open' };
  if (!policies.some((p) => p.decision !== 'deny')) return { kind: 'closed' };
  const [policy] = policies, include = policy.include ?? [];
  const simple = policies.length === 1 && policy.decision === 'allow' && !policy.exclude?.length && !policy.require?.length;
  const members = include.some(isMember), rest = fromRules(include.filter((r) => !isMember(r)));
  if (!simple || rest === null) return { kind: 'limited', who: policies.length === 1 ? (policy.name ? `Rule “${policy.name}”` : 'One rule') : `${policies.length} rules` };
  const names = [...(members ? ['members of this Cloudflare account'] : []), ...rest.split('\n').filter(Boolean)];
  const who = names.length > 3 ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} more` : names.join(', ');
  // A shared rule also decides about other applications.
  return policy.reusable || !policy.id ? { kind: 'limited', who } : { kind: 'limited', who, lines: rest, members, policy };
}

/** The rules that decide about one Worker, from the narrow to the wide. Wide rules that let everybody in are left out. */
export function rulesFor(apps: AccessApp[], tag: string) {
  const asks = (place: Place) => { const app = appAt(apps, place); return app && readSignIn(app).kind !== 'open' ? app : undefined; };
  const own = appAt(apps, { type: 'worker', worker_id: tag }), all = asks({ type: 'all_workers' }), allPreviews = asks({ type: 'all_preview_workers' });
  // What is said about a Worker counts for its previews too, also an exception.
  const ownOpen = !!own && readSignIn(own).kind === 'open';
  return { own, ownOpen, all, allPreviews, previewsAsk: own ? !ownOpen : !!(all || allPreviews) };
}

/** What is wrong with the list of people, or null. An empty text means that nobody is named yet. */
export function peopleProblem(text: string, members: boolean): string | null {
  const people = lines(text);
  if (!people.length) return members ? null : '';
  if (people.some((p) => /^everyone$/i.test(p))) return '“everyone” would let in anybody with an email address. Name the people instead.';
  if (people.some((p) => /^any service token$/i.test(p))) return 'A program cannot sign in. Give it a rule of its own under Access.';
  try {
    toRules(people);
    return null;
  } catch (e) {
    return (e as Error).message.replace(', IP range, "everyone" or "any service token"', ' or IP range');
  }
}

export const include = (text: string, members: boolean): Row[] => [...(members ? [{ cloudflare_account_member: {} }] : []), ...toRules(lines(text))];

/** The body for POST …/access/apps. */
export const newApp = (name: string, place: Place, people: Row[]) => ({
  type: 'self_hosted', name, session_duration: '24h',
  // An address is also the domain of the application. For a Worker, Cloudflare documents the destination alone.
  ...(place.type === 'public' ? { domain: place.uri } : {}),
  destinations: [place],
  policies: [{ name: 'Allowed people', decision: 'allow', include: people, precedence: 1 }],
});
/** Lets everybody in, as an exception from a rule for all Workers. */
export const openApp = (name: string, place: Place) => ({
  type: 'self_hosted', name, destinations: [place],
  policies: [{ name: 'Everyone', decision: 'bypass', include: [{ everyone: {} }], precedence: 1 }],
});

/** The body for PUT …/policies/{id}. Everything but the people stays. */
export function policyBody(policy: Policy, people: Row[]) {
  const { id: _id, uid: _uid, reusable: _reusable, created_at: _made, updated_at: _changed, app_count: _count, ...rest } = policy;
  return { ...rest, include: people };
}
