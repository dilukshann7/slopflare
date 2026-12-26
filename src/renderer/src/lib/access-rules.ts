/** The rules of Cloudflare Access: what a person can put together, and in plain words who gets in. */
import { block } from './cidr.ts';
import { country } from './format.ts';
import type { Row } from './resource.ts';

export interface Policy extends Row {
  id?: string;
  name?: string;
  decision: string;
  include?: Row[] | null;
  exclude?: Row[] | null;
  require?: Row[] | null;
  precedence?: number;
  /** False for one that belongs to a single application. */
  reusable?: boolean;
}

/** Lists of the account that give the IDs in rules a name. One that is missing still loads, and null could not be loaded. */
export type Source = 'groups' | 'logins' | 'tokens' | 'checks' | 'lists' | 'apps';
export type Names = Partial<Record<Source, Row[] | null>> & { /** Lists of which Cloudflare has more than was loaded. */ cut?: Source[] };

export const DECISIONS: [id: string, label: string, about: string][] = [
  ['allow', 'Allow after sign-in', 'People sign in first. Then these rules decide.'],
  ['deny', 'Block', 'Keeps people out, although a policy below would let them in.'],
  ['non_identity', 'Allow programs', 'For service tokens and client certificates. Nobody signs in.'],
  ['bypass', 'Allow without sign-in', 'Access steps aside: no sign-in, and nothing is written to the log.'],
];
export const decisionName = (id: string) => DECISIONS.find(([d]) => d === id)?.[1] ?? id;
/** Decisions that are made before anybody has signed in. Cloudflare looks at these policies first. */
const early = (decision: string) => decision === 'bypass' || decision === 'non_identity';

const join = (words: string[], last: string) => (words.length < 2 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} ${last} ${words.at(-1)}`);
/** Long lists of people are cut, short ones are named in full. */
const some = (words: string[], last: string, most = 4) => (words.length > most ? `${words.slice(0, most - 1).join(', ')} and ${words.length - most + 1} more` : join(words, last));

export const LOGIN_NAMES: Record<string, string> = {
  onetimepin: 'One-time PIN', google: 'Google', 'google-apps': 'Google Workspace', azureAD: 'Microsoft Entra ID', github: 'GitHub', okta: 'Okta', saml: 'SAML', linkedin: 'LinkedIn', oidc: 'OpenID Connect', onelogin: 'OneLogin',
  pingone: 'PingOne', cloudflare: 'Cloudflare account', passkeys: 'Passkey', facebook: 'Facebook', yandex: 'Yandex', centrify: 'Centrify', duo: 'Duo', nonidentity: 'Without sign-in',
};
export const loginName = (login: Row) => String(login.name || LOGIN_NAMES[login.type] || login.type);
/** Anybody can get an account there, so signing in says nothing about who somebody is. */
const PUBLIC_LOGINS: Record<string, string> = { onetimepin: 'an email address', google: 'a Google account', github: 'a GitHub account', linkedin: 'a LinkedIn account', facebook: 'a Facebook account', yandex: 'a Yandex account' };
const PUBLIC_MAIL = new Set('gmail.com googlemail.com outlook.com hotmail.com live.com msn.com yahoo.com ymail.com icloud.com me.com mac.com aol.com proton.me protonmail.com gmx.net gmx.de gmx.com web.de mail.com mail.ru yandex.com yandex.ru qq.com 163.com zoho.com'.split(' '));

/** Ways to prove who one is, as RFC 8176 names them. */
export const METHODS: [string, string][] = [
  ['mfa', 'a second factor'], ['hwk', 'a hardware key'], ['swk', 'a key in software'], ['otp', 'a one-time code'], ['fpt', 'a fingerprint'], ['face', 'the face'], ['iris', 'the iris'], ['vbm', 'the voice'], ['pin', 'a PIN'], ['pwd', 'a password'], ['sms', 'a text message'], ['tel', 'a phone call'], ['sc', 'a smart card'], ['wia', 'Windows sign-in'], ['kba', 'questions that only they can answer'], ['user', 'a test that somebody is there'], ['mca', 'several ways at once'], ['rba', 'a check of the risk'], ['geo', 'a check of the place'], ['pop', 'proof of a key'],
];

export interface Input {
  path: string;
  label: string;
  /** What can be chosen comes from this list. */
  from?: Source;
  only?: (row: Row) => boolean;
  options?: [string, string][];
  placeholder?: string;
  optional?: boolean;
  check?: (value: string) => string | null;
}
export interface Kind {
  id: string;
  label: string;
  /** Headings in the list of kinds. */
  section: 'People' | 'Sign-in' | 'Place and device' | 'Programs' | 'Your own check';
  /** Several values of one input make one rule each. Several inputs make one rule. None is a rule without a value. */
  inputs: Input[];
  hint?: string;
  /** Can only be answered after somebody has signed in. */
  identity?: true;
  /** Only counts in policies for programs. */
  program?: true;
  /** The people, for include and exclude: "everyone at example.com". */
  who: (values: Row[], names: Names) => string;
  /** What they have to do besides, for require: "be in Germany". */
  must: (values: Row[], names: Names) => string;
}

const nameIn = (names: Names, list: Source, id: string, name = (r: Row) => String(r.name || r.id)) => { const rows = names[list], row = rows?.find((r) => r.id === id); return row ? name(row) : rows && !names.cut?.includes(list) ? 'one that no longer exists' : rows === undefined ? '…' : id; };
const quoted = (text: string) => `“${text}”`;
/** A login method in the middle of a sentence. Only its type has an article. */
const loginWords = (login: Row) => (login.name ? String(login.name) : ({ onetimepin: 'a one-time PIN', cloudflare: 'a Cloudflare account', passkeys: 'a passkey' }[login.type as string] ?? loginName(login)));
const domainName = (d: string) => d.replace(/^@/, '');
const DOMAIN = /^[^\s@.]+(\.[^\s@.]+)+$/;
const isDomain = (v: string) => (DOMAIN.test(domainName(v)) ? null : `“${v}” is not a domain, such as example.com.`);
const isEmail = (v: string) => (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? null : `“${v}” is not an email address.`);
export const isNetwork = (v: string) => (block(v) ? null : `“${v}” is not an IP address or range, such as 203.0.113.0/24.`);
const isHttps = (v: string) => (/^https:\/\/[^\s/]+\.[^\s/]+/.test(v) ? null : 'The address has to start with https://.');
const provider = (type: string, label: string): Input => ({ path: 'identity_provider_id', label, from: 'logins', only: (r) => r.type === type });
const hosts = (v: Row) => { try { return new URL(v.evaluate_url).hostname; } catch { return 'your own check'; } };

/** A kind of rule that names groups at one login service. */
const atLogin = (id: string, type: string, label: string, inputs: Input[], phrase: (v: Row) => string, hint?: string): Kind => ({
  id, label, section: 'Sign-in', identity: true, hint, inputs: [provider(type, 'Login method'), ...inputs],
  who: (vs) => `everyone in ${join(vs.map(phrase), 'or')}`, must: (vs) => `be in ${join(vs.map(phrase), 'and')}`,
});

export const RULES: Kind[] = [
  { id: 'email', label: 'Email address', section: 'People', identity: true, inputs: [{ path: 'email', label: 'Email addresses', placeholder: 'ana@example.com', check: isEmail }], who: (vs) => some(vs.map((v) => v.email), 'and'), must: (vs) => `have the address ${join(vs.map((v) => v.email), 'and')}` },
  { id: 'email_domain', label: 'Emails ending in', section: 'People', identity: true, inputs: [{ path: 'domain', label: 'Domains', placeholder: 'example.com', check: isDomain }], who: (vs) => `everyone at ${some(vs.map((v) => domainName(v.domain)), 'or')}`, must: (vs) => `have an address at ${join(vs.map((v) => domainName(v.domain)), 'and')}` },
  { id: 'group', label: 'Group', section: 'People', hint: 'Groups are made in the list of groups.', inputs: [{ path: 'id', label: 'Groups', from: 'groups' }], who: (vs, n) => `everyone in the group ${join(vs.map((v) => quoted(nameIn(n, 'groups', v.id))), 'or')}`, must: (vs, n) => `be in the group ${join(vs.map((v) => quoted(nameIn(n, 'groups', v.id))), 'and')}` },
  { id: 'email_list', label: 'Email list', section: 'People', identity: true, hint: 'Lists are made under Gateway.', inputs: [{ path: 'id', label: 'Lists', from: 'lists', only: (r) => r.type === 'EMAIL' }], who: (vs, n) => `everyone on the list ${join(vs.map((v) => quoted(nameIn(n, 'lists', v.id))), 'or')}`, must: (vs, n) => `be on the list ${join(vs.map((v) => quoted(nameIn(n, 'lists', v.id))), 'and')}` },
  { id: 'cloudflare_account_member', label: 'Member of this Cloudflare account', section: 'People', identity: true, hint: 'They sign in with the login method “Cloudflare account”.', inputs: [], who: ([v]) => (v?.account_id ? 'members of a certain Cloudflare account' : 'members of this Cloudflare account'), must: ([v]) => (v?.account_id ? 'be a member of a certain Cloudflare account' : 'be a member of this Cloudflare account') },
  { id: 'everyone', label: 'Everyone', section: 'People', inputs: [], who: () => 'everyone', must: () => '' },
  { id: 'login_method', label: 'Login method', section: 'Sign-in', identity: true, inputs: [{ path: 'id', label: 'Login methods', from: 'logins' }], who: (vs, n) => `everyone who signs in with ${join(vs.map((v) => nameIn(n, 'logins', v.id, loginWords)), 'or')}`, must: (vs, n) => `sign in with ${join(vs.map((v) => nameIn(n, 'logins', v.id, loginWords)), 'and')}` },
  { id: 'auth_method', label: 'Way of signing in', section: 'Sign-in', identity: true, hint: 'The login method has to tell Cloudflare about it. Many do not.', inputs: [{ path: 'auth_method', label: 'Ways', options: METHODS }], who: (vs) => `everyone who signs in with ${join(vs.map((v) => methodName(v.auth_method)), 'or')}`, must: (vs) => `sign in with ${join(vs.map((v) => methodName(v.auth_method)), 'and')}` },
  atLogin('azureAD', 'azureAD', 'Microsoft Entra group', [{ path: 'id', label: 'Object ID of the group', placeholder: 'aa0a4aab-672b-4bdb-bc33-a59f1130a11f' }], (v) => `the Entra group ${v.id}`),
  atLogin('gsuite', 'google-apps', 'Google Workspace group', [{ path: 'email', label: 'Address of the group', placeholder: 'devs@example.com', check: isEmail }], (v) => `the Google group ${v.email}`),
  atLogin('github-organization', 'github', 'GitHub organization', [{ path: 'name', label: 'Organization', placeholder: 'example' }, { path: 'team', label: 'Team', placeholder: 'api-team', optional: true }], (v) => (v.team ? `the team ${v.team} of the GitHub organization ${v.name}` : `the GitHub organization ${v.name}`)),
  atLogin('okta', 'okta', 'Okta group', [{ path: 'name', label: 'Name of the group', placeholder: 'devs' }], (v) => `the Okta group ${v.name}`),
  { id: 'saml', label: 'SAML attribute', section: 'Sign-in', identity: true, inputs: [provider('saml', 'Login method'), { path: 'attribute_name', label: 'Attribute', placeholder: 'department' }, { path: 'attribute_value', label: 'Value', placeholder: 'engineering' }], who: (vs) => `everyone with ${join(vs.map((v) => `${v.attribute_name} = ${v.attribute_value}`), 'or')} at the SAML login`, must: (vs) => `have ${join(vs.map((v) => `${v.attribute_name} = ${v.attribute_value}`), 'and')} at the SAML login` },
  { id: 'oidc', label: 'OpenID Connect claim', section: 'Sign-in', identity: true, inputs: [provider('oidc', 'Login method'), { path: 'claim_name', label: 'Claim', placeholder: 'department' }, { path: 'claim_value', label: 'Value', placeholder: 'engineering' }], who: (vs) => `everyone with ${join(vs.map((v) => `${v.claim_name} = ${v.claim_value}`), 'or')} at the OpenID login`, must: (vs) => `have ${join(vs.map((v) => `${v.claim_name} = ${v.claim_value}`), 'and')} at the OpenID login` },
  { id: 'auth_context', label: 'Entra authentication context', section: 'Sign-in', identity: true, inputs: [provider('azureAD', 'Login method'), { path: 'id', label: 'ID of the context' }, { path: 'ac_id', label: 'ACID of the context', placeholder: 'c1' }], who: (vs) => `everyone who meets the Entra authentication context ${join(vs.map((v) => v.ac_id), 'or')}`, must: (vs) => `meet the Entra authentication context ${join(vs.map((v) => v.ac_id), 'and')}` },
  { id: 'user_risk_score', label: 'Risk score', section: 'Sign-in', identity: true, hint: 'Cloudflare works out this score on the Enterprise plan only.', inputs: [{ path: 'user_risk_score', label: 'Scores', options: [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['unscored', 'Not scored yet']] }], who: (vs) => `everyone whose risk score is ${join(vs.flatMap((v) => v.user_risk_score ?? []), 'or')}`, must: (vs) => `have a risk score that is ${vs.map((v) => join(v.user_risk_score ?? [], 'or')).join(', and also ')}` },
  { id: 'geo', label: 'Country', section: 'Place and device', inputs: [{ path: 'country_code', label: 'Countries' }], who: (vs) => `everyone in ${some(vs.map((v) => country(v.country_code)), 'or', 6)}`, must: (vs) => `be in ${join(vs.map((v) => country(v.country_code)), 'and')}` },
  { id: 'ip', label: 'IP range', section: 'Place and device', inputs: [{ path: 'ip', label: 'Addresses or ranges', placeholder: '203.0.113.0/24', check: isNetwork }], who: (vs) => `everyone on the network ${some(vs.map((v) => v.ip), 'or')}`, must: (vs) => `be on the network ${join(vs.map((v) => v.ip), 'and')}` },
  { id: 'ip_list', label: 'IP list', section: 'Place and device', hint: 'Lists are made under Gateway.', inputs: [{ path: 'id', label: 'Lists', from: 'lists', only: (r) => r.type === 'IP' }], who: (vs, n) => `everyone on a network of the list ${join(vs.map((v) => quoted(nameIn(n, 'lists', v.id))), 'or')}`, must: (vs, n) => `be on a network of the list ${join(vs.map((v) => quoted(nameIn(n, 'lists', v.id))), 'and')}` },
  { id: 'device_posture', label: 'Device check', section: 'Place and device', hint: 'Checks are made under Devices. They need the Cloudflare client on the device.', inputs: [{ path: 'integration_uid', label: 'Checks', from: 'checks' }], who: (vs, n) => `everyone whose device passes ${join(vs.map((v) => quoted(nameIn(n, 'checks', v.integration_uid))), 'or')}`, must: (vs, n) => `use a device that passes ${join(vs.map((v) => quoted(nameIn(n, 'checks', v.integration_uid))), 'and')}` },
  { id: 'certificate', label: 'Valid client certificate', section: 'Programs', hint: 'From an authority that you added under Client certificates, for the address of the application.', inputs: [], who: () => 'everyone with a valid client certificate', must: () => 'have a valid client certificate' },
  { id: 'common_name', label: 'Client certificate with a name', section: 'Programs', hint: 'The common name in the certificate, in the same spelling.', inputs: [{ path: 'common_name', label: 'Common names', placeholder: 'warehouse-scanner' }], who: (vs) => `everyone with a client certificate for ${some(vs.map((v) => v.common_name), 'or')}`, must: (vs) => `have a client certificate for ${join(vs.map((v) => v.common_name), 'and')}` },
  { id: 'service_token', label: 'Service token', section: 'Programs', program: true, inputs: [{ path: 'token_id', label: 'Service tokens', from: 'tokens' }], who: (vs, n) => `programs with the service token ${join(vs.map((v) => quoted(nameIn(n, 'tokens', v.token_id))), 'or')}`, must: (vs, n) => `send the service token ${join(vs.map((v) => quoted(nameIn(n, 'tokens', v.token_id))), 'and')}` },
  { id: 'any_valid_service_token', label: 'Any service token', section: 'Programs', program: true, inputs: [], who: () => 'programs with any service token of this account', must: () => 'send a service token of this account' },
  { id: 'service_token_tag', label: 'Service token with a tag', section: 'Programs', program: true, inputs: [{ path: 'key', label: 'Tag', placeholder: 'environment' }, { path: 'value', label: 'Value', placeholder: 'production' }], who: (vs) => `programs with a service token that is tagged ${join(vs.map((v) => `${v.key} = ${v.value}`), 'or')}`, must: (vs) => `send a service token that is tagged ${join(vs.map((v) => `${v.key} = ${v.value}`), 'and')}` },
  { id: 'linked_app_token', label: 'Token of another application', section: 'Programs', program: true, hint: 'Tokens that an OpenID Connect application of yours gave out.', inputs: [{ path: 'app_uid', label: 'Applications', from: 'apps', only: (r) => r.type === 'saas' && r.saas_app?.auth_type === 'oidc' }], who: (vs, n) => `programs with a token of ${join(vs.map((v) => quoted(nameIn(n, 'apps', v.app_uid))), 'or')}`, must: (vs, n) => `send a token of ${join(vs.map((v) => quoted(nameIn(n, 'apps', v.app_uid))), 'and')}` },
  { id: 'external_evaluation', label: 'Your own service decides', section: 'Your own check', identity: true, hint: 'Cloudflare asks this address at every sign-in.', inputs: [{ path: 'evaluate_url', label: 'Address that decides', placeholder: 'https://check.example.com', check: isHttps }, { path: 'keys_url', label: 'Address of its keys', placeholder: 'https://check.example.com/keys', check: isHttps }], who: (vs) => `everyone whom ${join(vs.map(hosts), 'or')} accepts`, must: (vs) => `be accepted by ${join(vs.map(hosts), 'and')}` },
];
const methodName = (id: string) => METHODS.find(([m]) => m === id)?.[1] ?? `“${id}”`;
export const kindOf = (rule: Row): Kind | undefined => { const keys = Object.keys(rule); return keys.length === 1 && rule[keys[0]] !== null && typeof rule[keys[0]] === 'object' ? RULES.find((k) => k.id === keys[0]) : undefined; };
/** What can be chosen under a decision. A kind that is there already stays. */
export const offered = (decision: string | undefined) => RULES.filter((k) => (decision === undefined ? true : early(decision) ? !k.identity : !k.program));

/** The lists that are needed to put these rules into words. */
export function sourcesOf(rules: Row[]): Source[] {
  const found = new Set(rules.flatMap((r) => kindOf(r)?.inputs.flatMap((i) => (i.from && (i.path !== 'identity_provider_id') ? [i.from] : [])) ?? []));
  // The words of a group say nothing about what is inside, and that can be everybody.
  if (found.has('groups')) found.add('logins').add('checks');
  return [...found];
}
export const rulesOf = (policies: Policy[]): Row[] => policies.flatMap((p) => [p.include, p.exclude, p.require].flatMap((list) => list ?? []));

/* ---------- In words ---------- */

/** Rules of the same kind belong together, in the order in which each kind first appears. */
function byKind(rules: Row[]): { kind?: Kind; values: Row[] }[] {
  const found: { kind?: Kind; values: Row[] }[] = [];
  for (const rule of rules) {
    const kind = kindOf(rule), same = kind && found.find((f) => f.kind === kind);
    if (same) same.values.push(rule[kind.id]);
    else found.push({ kind, values: [kind ? rule[kind.id] : rule] });
  }
  return found;
}
const UNKNOWN = 'whoever matches a rule that Slopflare does not know';
export const phrases = (rules: Row[] | null | undefined, names: Names) => byKind(rules ?? []).map(({ kind, values }) => kind?.who(values, names) ?? UNKNOWN);
export const demands = (rules: Row[] | null | undefined, names: Names) => byKind(rules ?? []).map(({ kind, values }) => (kind ? kind.must(values, names) : 'match a rule that Slopflare does not know')).filter(Boolean);

const third = (must: string) => must.replace(/^\w+/, (verb) => ({ have: 'has', be: 'is' })[verb] ?? (verb === 'match' ? 'matches' : `${verb}s`));
export const first = (text: string) => (/^\S+@/.test(text) ? text : text.charAt(0).toUpperCase() + text.slice(1));

/** The people that a policy or a group is about, as the beginning of a sentence: "Everyone at example.com who signs in with Google". */
export function saysWho({ include, exclude, require }: Pick<Policy, 'include' | 'exclude' | 'require'>, names: Names): string {
  const who = phrases(include, names), must = demands(require, names), but = phrases(exclude, names);
  if (!who.length) return 'Nobody';
  const flows = who.length === 1 && /^everyone\b(?!.* (whose|whom) )/.test(who[0]);
  const text = !must.length ? join(who, 'and') : flows ? `${who[0]}${/ who /.test(who[0]) ? ' and' : ' who'} ${join(must.map(third), 'and')}` : `${join(who, 'and')}, but only if they ${join(must.map((m) => m.replace(/^be /, 'are ')), 'and')}`;
  return first(`${text}${but.length ? `, except ${join(but, 'and')}` : ''}`);
}

const EFFECT: Record<string, string> = { allow: 'can open it after signing in', deny: 'cannot open it', non_identity: 'can open it without signing in', bypass: 'can open it without signing in' };
/** One policy as a sentence. */
export const saysPolicy = (policy: Policy, names: Names) => {
  const who = saysWho(policy, names);
  if (who === 'Nobody') return policy.decision === 'deny' ? 'This policy blocks nobody.' : 'This policy lets nobody in.';
  return `${who}${/, (but only if|except) /.test(who) ? ',' : ''} ${EFFECT[policy.decision] ?? `gets the decision “${policy.decision}”`}.`;
};
/** What else happens to people whom a policy lets in. */
export function extras(policy: Policy): string[] {
  const mfa = policy.mfa_config;
  return [
    ...(policy.approval_required ? ['Somebody has to approve each session'] : []), ...(policy.purpose_justification_required ? ['They have to say why'] : []), ...(policy.isolation_required ? ['Opens in an isolated browser'] : []),
    ...(mfa?.mfa_disabled ? ['No second factor from Access'] : mfa?.allowed_authenticators?.length ? ['Access asks for a second factor'] : []),
    ...(policy.connection_rules?.ssh?.usernames?.length ? [`As ${join(policy.connection_rules.ssh.usernames, 'or')} on the server`] : []),
  ];
}

/* ---------- Who gets in ---------- */

const REACHES = ['all', 'wide', 'unknown', 'few'] as const;
/**
 * How many people a rule can let in: everybody there is, people whom nobody has chosen, or only certain ones.
 * It is unknown while a list is loading, when it was refused or cut off, and when what the rule names is not in it.
 */
export type Reach = (typeof REACHES)[number];
const more = (a: Reach, b: Reach): Reach => REACHES.find((r) => r === a || r === b)!;
function reachOfRule(rule: Row, names: Names, depth = 0): Reach {
  const kind = kindOf(rule), v = kind && rule[kind.id];
  switch (kind?.id) {
    case 'everyone': return 'all';
    case 'login_method': { const login = names.logins?.find((l) => l.id === v.id); return !login ? 'unknown' : PUBLIC_LOGINS[login.type] ? 'wide' : 'few'; }
    case 'email_domain': return PUBLIC_MAIL.has(domainName(String(v.domain)).toLowerCase()) ? 'wide' : 'few';
    case 'geo': case 'auth_method': case 'user_risk_score': return 'wide';
    case 'ip': { const size = Number(/\/(\d+)$/.exec(String(v.ip))?.[1] ?? 32); return size === 0 ? 'all' : size < 8 ? 'wide' : 'few'; }
    // Also passed by the free client that anybody can install.
    case 'device_posture': { const check = names.checks?.find((c) => c.id === v.integration_uid); return !check ? 'unknown' : check.type === 'warp' ? 'wide' : 'few'; }
    // Cloudflare does not let groups contain each other in a circle, but a changed list could look like one.
    case 'group': { const group = depth < 4 ? names.groups?.find((g) => g.id === v.id) : undefined; return group ? reachOf(group, names, depth + 1) : 'unknown'; }
    default: return kind ? 'few' : 'unknown';
  }
}
/** Every rule under "require" has to match, so a single one that names people is enough to keep the others out. */
export function reachOf({ include, require }: Pick<Policy, 'include' | 'require'>, names: Names, depth = 0): Reach {
  const open = (include ?? []).map((r) => reachOfRule(r, names, depth)).reduce(more, 'few');
  const limits = (require ?? []).map((r) => reachOfRule(r, names, depth));
  return open === 'few' || limits.includes('few') ? 'few' : open === 'unknown' || limits.includes('unknown') ? 'unknown' : limits.includes('wide') ? 'wide' : open;
}
/** Whether really nobody is left out, also not by a group that has an exception or a condition of its own. */
function everybody({ include, exclude, require }: Pick<Policy, 'include' | 'exclude' | 'require'>, names: Names, depth = 0): boolean {
  const all = (rule: Row): boolean => { const kind = kindOf(rule)?.id, group = kind === 'group' && depth < 4 ? names.groups?.find((g) => g.id === rule.group.id) : undefined; return kind === 'everyone' || (!!group && everybody(group, names, depth + 1)); };
  return !exclude?.length && (include ?? []).some(all) && (require ?? []).every(all);
}
/** Whether something is still loading that says who gets in. */
export const isLoading = (rules: Row[], names: Names) => sourcesOf(rules).some((s) => (s === 'groups' || s === 'logins' || s === 'checks') && names[s] === undefined);

/** Whether a rule can only be answered after a sign-in, also one that is inside a group. */
function needsSignIn(rule: Row, names: Names, depth = 0): boolean {
  const kind = kindOf(rule), group = kind?.id === 'group' && depth < 4 ? names.groups?.find((g) => g.id === rule.group.id) : undefined;
  return !!kind?.identity || (!!group && rulesOf([group as Policy]).some((r) => needsSignIn(r, names, depth + 1)));
}

export interface Note {
  /** `bad`: somebody gets in, or is locked out, who should not. */
  level: 'bad' | 'warn';
  text: string;
  /** Only until everything is loaded. */
  wait?: true;
}
const note = (level: Note['level'], text: string): Note => ({ level, text });

/** Nobody can meet two of these at the same moment. */
const SINGLE: Record<string, [one: string, two: string]> = { email: ['email', 'two email addresses'], email_domain: ['domain', 'an address at two domains'], geo: ['country_code', 'in two countries'], login_method: ['id', 'signed in with two login methods'] };

/** What somebody should know about a policy before it is saved. */
export function notesOf(policy: Policy, names: Names): Note[] {
  const { decision } = policy, include = policy.include ?? [], all = rulesOf([policy]), kinds = byKind(all), out: Note[] = [], reach = reachOf(policy, names);
  const wide = include.filter((r) => reachOfRule(r, names) !== 'few').map(kindOf);
  if (decision === 'allow' && reach === 'all') out.push(note('bad', 'This lets in anybody who can sign in. With a one-time PIN, that is everybody in the world who has an email address.'));
  if (decision === 'allow' && reach === 'wide') {
    const logins = [...new Set(include.flatMap((r) => PUBLIC_LOGINS[names.logins?.find((l) => l.id === r.login_method?.id)?.type] ?? []))], mails = include.map((r) => domainName(String(r.email_domain?.domain ?? '')).toLowerCase()).filter((d) => PUBLIC_MAIL.has(d));
    out.push(note('bad', logins.length ? `This lets in anybody in the world with ${join(logins, 'or')}, because everybody can get one. Name the people, their domain or a group as well.`
      : mails.length ? `Anybody can get an address at ${join(mails, 'or')}, so this lets in people whom you do not know. Name their addresses instead.`
      : wide.some((k) => k?.id === 'geo') ? 'This lets in anybody in these countries who can sign in, not only your people. Put the country under “Must also match”, and the people here.'
      : 'This names nobody in particular, so it also lets in people whom you do not know. Name the people, their domain or a group as well.'));
  }
  if (decision === 'bypass' && reach === 'all') out.push(note('bad', 'This makes the application public. Everybody on the internet can open it without signing in, and nothing is logged.'));
  if (decision === 'non_identity' && reach === 'all') out.push(note('bad', 'This lets everybody in without signing in. Choose the service tokens or certificates that may come in.'));
  if (early(decision) && reach === 'wide') out.push(note('bad', 'Nobody has to sign in here, so this opens the application for everybody who matches, whoever they are.'));
  if (decision !== 'deny' && reach === 'unknown') {
    out.push(isLoading(all, names) ? { ...note('bad', 'The groups, login methods and device checks are still loading. Until then, it is not known who gets in.'), wait: true }
      : note('bad', `It is not known who gets in, because Slopflare could not read a group, a login method, a device check or a rule. It may be ${early(decision) ? 'everybody on the internet, without signing in' : 'anybody who can sign in'}.`));
  }
  if (early(decision) && all.some((r) => needsSignIn(r, names))) out.push(note('warn', 'This policy counts before anybody has signed in, so it cannot know their address, group or login method. Cloudflare refuses or ignores such rules here.'));
  if (!early(decision) && kinds.some((k) => k.kind?.program)) out.push(note('warn', 'Service tokens only work with the decision “Allow programs”. Here they are ignored.'));
  if (decision === 'deny' && everybody(policy, names)) out.push(note('warn', 'This blocks everybody. No policy below it counts any more.'));
  if (decision !== 'deny' && everybody({ include: policy.exclude }, names)) out.push(note('bad', 'Everyone is excepted, so nobody gets in with this policy.'));
  return [...out, ...impossible(policy.require)];
}
/** Things under "require" that cannot all be true. */
export function impossible(require: Row[] | null | undefined): Note[] {
  return byKind(require ?? []).flatMap(({ kind, values }) => { const [path, words] = SINGLE[kind?.id ?? ''] ?? []; return path && new Set(values.map((v) => v[path])).size > 1 ? [note('bad', `Nobody can ${/^(in|signed)/.test(words) ? 'be' : 'have'} ${words} at once, so nobody gets in. Put them into a group, where one is enough, and choose the group here.`)] : []; });
}

/** Policies in the order in which Cloudflare looks at them. */
export const inForce = (policies: Policy[]) => {
  const list = [...policies].sort((a, b) => (a.precedence ?? 0) - (b.precedence ?? 0));
  return [...list.filter((p) => early(p.decision)), ...list.filter((p) => !early(p.decision))];
};

export type State = 'closed' | 'public' | 'anybody' | 'loose' | 'unknown' | 'limited';
/** Who can open an application, from all of its policies. What is excepted, or blocked further up, keeps out single people and not the rest. */
export function stateOf(policies: Policy[] | null | undefined, names: Names): State {
  let state: State = 'closed';
  for (const policy of inForce(policies ?? [])) {
    if (!policy.include?.length) continue;
    const reach = reachOf(policy, names);
    if (policy.decision === 'deny') {
      if (everybody(policy, names)) break;
      continue;
    }
    if (reach === 'all') return early(policy.decision) ? 'public' : 'anybody';
    if (reach === 'wide') state = 'loose';
    else if (reach === 'unknown' && state !== 'loose') state = 'unknown';
    else if (state === 'closed') state = 'limited';
  }
  return state;
}
export const STATES: Record<State, [status: string, label: string, text: string]> = {
  closed: ['failed', 'Closed', 'Nobody can open it, because no policy lets anybody in.'],
  public: ['failed', 'Public', 'Everybody on the internet can open it without signing in.'],
  anybody: ['pending', 'Open to all', 'Anybody who can sign in gets in, whoever they are.'],
  loose: ['pending', 'Loose', 'People whom nobody has chosen can get in too.'],
  unknown: ['pending', 'Not known', 'It is not known who gets in, because Slopflare could not read a group, a login method, a device check or a rule.'],
  limited: ['active', 'Limited', 'Only the people below get in.'],
};

/** The state in words. Without the names that it depends on, it is too early to say more. */
export function saysState(policies: Policy[] | null | undefined, names: Names): (typeof STATES)[State] {
  const state = stateOf(policies, names);
  return state === 'unknown' && isLoading(rulesOf(policies ?? []), names) ? ['pending', 'Loading', 'The groups, login methods and device checks are still loading, so it is not known yet who gets in.'] : STATES[state];
}

/* ---------- The form ---------- */

/** One line of the form: a kind with one or more values. */
export interface Line {
  key: number;
  kind: string;
  /** Of the only input, one for each rule. */
  values: string[];
  /** Of several inputs, for one rule. */
  parts: Record<string, string>;
  /** The rules that the line was made from. Whatever the form does not show stays in them. */
  was: Row[];
}
let keys = 0;
export const newLine = (kind = 'email'): Line => ({ key: ++keys, kind, values: [], parts: {}, was: [] });
const single = (kind: Kind) => kind.inputs.length === 1;
const LISTED = 'user_risk_score';

export function toLines(rules: Row[] | null | undefined): Line[] {
  const lines: Line[] = [];
  for (const rule of rules ?? []) {
    const kind = kindOf(rule), v = kind && rule[kind.id];
    // Under "require", two rules with a list of scores ask for both of them, and one list for any of its scores.
    const same = kind && single(kind) && kind.id !== LISTED && lines.find((l) => l.kind === kind.id);
    if (same) { same.values.push(...[v[kind.inputs[0].path]].flat().map(String)); same.was.push(rule); }
    else lines.push({ ...newLine(kind?.id ?? ''), was: [rule], values: kind && single(kind) ? [v[kind.inputs[0].path]].flat().map(String) : [], parts: kind && !single(kind) ? Object.fromEntries(kind.inputs.map((i) => [i.path, String(v[i.path] ?? '')])) : {} });
  }
  return lines;
}
const tidyValue = (kind: string, value: string) => (kind === 'email_domain' ? domainName(value.trim()).toLowerCase() : kind === 'ip' && !value.includes('/') ? `${value.trim()}/${value.includes(':') ? 128 : 32}` : value.trim());

/** The rules of the form. A rule that nobody touched is the same object as before. */
export function toRules(lines: Line[]): Row[] {
  return lines.flatMap((line): Row[] => {
    const kind = RULES.find((k) => k.id === line.kind);
    if (!kind) return line.was;
    if (!kind.inputs.length) return line.was.length ? line.was : [{ [kind.id]: {} }];
    const [input] = kind.inputs;
    if (kind.id === LISTED) { const [was] = line.was; return was && JSON.stringify([was[LISTED][LISTED]].flat()) === JSON.stringify(line.values) ? line.was : [{ [LISTED]: { [LISTED]: line.values } }]; }
    if (single(kind)) return [...new Set(line.values)].map((value) => line.was.find((r) => String(r[kind.id]?.[input.path]) === value) ?? { [kind.id]: { [input.path]: tidyValue(kind.id, value) } });
    const [was] = line.was, old = was?.[kind.id] ?? {};
    if (was && kind.inputs.every((i) => String(old[i.path] ?? '') === (line.parts[i.path] ?? ''))) return line.was;
    const next: Row = { ...old };
    for (const i of kind.inputs) { const value = (line.parts[i.path] ?? '').trim(); if (value) next[i.path] = value; else delete next[i.path]; }
    return [{ [kind.id]: next }];
  });
}
/** The first thing that is missing or wrong in the form, or null. */
export function linesProblem(lines: Line[]): string | null {
  for (const line of lines) {
    const kind = RULES.find((k) => k.id === line.kind);
    if (!kind?.inputs.length) continue;
    if (single(kind)) {
      if (!line.values.length) return `Choose something for “${kind.label}”, or take the rule out.`;
      const known = new Set(line.was.map((r) => String(r[kind.id]?.[kind.inputs[0].path])));
      for (const v of line.values) { const wrong = !known.has(v) && kind.inputs[0].check?.(v); if (wrong) return wrong; }
    } else for (const i of kind.inputs) {
      const value = (line.parts[i.path] ?? '').trim();
      if (!value && !i.optional) return `“${kind.label}” needs the field “${i.label}”.`;
      const wrong = value && i.check?.(value);
      if (wrong) return wrong;
    }
  }
  return null;
}

/* ---------- What is sent ---------- */

/** What the API writes by itself and does not take back. */
const READ_ONLY = new Set(['id', 'uid', 'created_at', 'updated_at', 'app_count', 'reusable', 'is_default', 'aud']);
/** A policy or group for PUT: everything that it had, with the changes. Cloudflare drops what a request leaves out. Empty values are refused, so they are left out. */
export function ruleBody(now: Row, change: Row): Row {
  const body: Row = {};
  for (const [name, value] of Object.entries({ ...now, ...change })) if (!READ_ONLY.has(name) && value !== null && value !== undefined && value !== '') body[name] = value;
  // Without it, the rules under "except" and "must also match" could stay.
  for (const name of ['exclude', 'require']) body[name] ??= [];
  if (Array.isArray(now.is_default) && now.is_default.length) body.is_default = true;
  return body;
}

/** Seconds of a time such as 1h30m. Undefined if it is no time. */
export function secondsOf(text: unknown): number | undefined {
  const parts = [...String(text ?? '').matchAll(/([\d.]+)(ms|[smhd])/g)];
  return parts.length ? parts.reduce((sum, [, n, unit]) => sum + Number(n) * { ms: 0.001, s: 1, m: 60, h: 3600, d: 86_400 }[unit as 'ms' | 's' | 'm' | 'h' | 'd'], 0) : undefined;
}
/** A time in words: "6 hours", "1 month". */
export function timeWords(text: unknown): string {
  const seconds = secondsOf(text);
  if (seconds === undefined) return '';
  if (!seconds) return 'every time';
  const [size, unit] = ([[2_628_000, 'month'], [604_800, 'week'], [86_400, 'day'], [3600, 'hour'], [60, 'minute'], [1, 'second']] as const).find(([s]) => seconds >= s && Number.isInteger(seconds / s)) ?? [1, 'second'];
  return `${seconds / size} ${unit}${seconds === size ? '' : 's'}`;
}
/** How long a sign-in can count, from Cloudflare's own choices. */
export const SESSIONS: [string, string][] = [['0s', 'Every time'], ['15m', '15 minutes'], ['30m', '30 minutes'], ['6h', '6 hours'], ['12h', '12 hours'], ['24h', '1 day'], ['168h', '1 week'], ['730h', '1 month']];
/** For the second factor of Access, which takes only minutes and hours, up to 30 days. */
export const MFA_TIMES: [string, string][] = [['0m', 'Every time'], ...SESSIONS.filter(([id]) => !['0s', '730h'].includes(id)), ['720h', '30 days']];
/** The choices, with the present value among them if it is another one. */
export const sessionChoices = (now: unknown, choices = SESSIONS): [string, string][] => {
  const seconds = secondsOf(now);
  return seconds === undefined || choices.some(([id]) => secondsOf(id) === seconds) ? choices : [...choices, [String(now), timeWords(now)]];
};
/** The choice that means the same as the present value: 1440m is 24h. */
export const sessionChoice = (now: unknown, choices = SESSIONS) => { const seconds = secondsOf(now); return seconds === undefined ? '' : (choices.find(([id]) => secondsOf(id) === seconds)?.[0] ?? String(now)); };

export const AUTHENTICATORS: [string, string][] = [['totp', 'Code from an app'], ['security_key', 'Security key'], ['biometrics', 'Fingerprint or face on the device']];
export const SSH_AUTHENTICATORS: [string, string][] = [['piv_key', 'YubiKey with PIV'], ['ssh_fido2_key', 'YubiKey with FIDO2']];
