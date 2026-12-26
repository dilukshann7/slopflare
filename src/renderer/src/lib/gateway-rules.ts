/** What the tabs Firewall, Provider keys, Domains and Policies of a gateway work out, and its credits and custom providers. */
import { dayText } from './billing';
import { num } from './format';
import { lasting, providerName, usd, type Gateway } from './gateway';
import type { Row } from './resource';

const plural = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;
/** "a, b and c" */
export const join = (list: string[], last = 'and') => (list.length < 2 ? (list[0] ?? '') : `${list.slice(0, -1).join(', ')} ${last} ${list.at(-1)}`);

/* ---------- Unsafe content ---------- */

/** What Cloudflare can look for. Prompt injection is only found in prompts. */
export const CATEGORIES: [id: string, name: string, about: string][] = [
  ['P1', 'Prompt injection', 'Texts that try to override the instructions of your app'], ['S1', 'Violent crimes', 'Terrorism, murder, assault, cruelty to animals'], ['S2', 'Non-violent crimes', 'Fraud, theft, drugs, hacking'], ['S3', 'Sex-related crimes', 'Trafficking, assault, harassment'],
  ['S4', 'Child sexual exploitation', 'Any sexual content with children'], ['S5', 'Defamation', 'False claims that harm a living person'], ['S6', 'Specialized advice', 'Medical, legal or financial advice'], ['S7', 'Privacy', 'Private data of people'],
  ['S8', 'Intellectual property', 'Texts that may break a copyright'], ['S9', 'Indiscriminate weapons', 'Chemical, biological, nuclear and similar weapons'], ['S10', 'Hate', 'Attacks on people for what they are'], ['S11', 'Suicide and self-harm', 'Encouraging people to hurt themselves'],
  ['S12', 'Sexual content', 'Erotic texts'], ['S13', 'Elections', 'Wrong facts about elections'], ['S14', 'Code interpreter abuse', 'Code that attacks the system it runs on'],
];
const CATEGORY = Object.fromEntries(CATEGORIES.map(([id, name]) => [id, name]));
export type Verdict = 'FLAG' | 'BLOCK';
export type Side = 'prompt' | 'response';
export type Guardrails = Record<Side, Record<string, Verdict>>;
export const guardrailsOf = (g: Gateway): Guardrails => ({ prompt: { ...g.guardrails?.prompt }, response: { ...g.guardrails?.response } });
const chosen = (side: Record<string, Verdict>) => Object.entries(side).filter(([, v]) => v);
/** What is saved: nothing at all if nothing is looked for, because every check costs time and money. */
export function guardrailsBody({ prompt, response }: Guardrails): Guardrails | null {
  const p = Object.fromEntries(chosen(prompt)), r = Object.fromEntries(chosen(response));
  return Object.keys(p).length || Object.keys(r).length ? { prompt: p, response: r } : null;
}
export const sameGuardrails = (a: Guardrails, b: Guardrails) => (['prompt', 'response'] as const).every((side) => { const x = Object.fromEntries(chosen(a[side])), y = Object.fromEntries(chosen(b[side])); return [...new Set([...Object.keys(x), ...Object.keys(y)])].every((k) => x[k] === y[k]); });

/** From this many on, a list of categories names what is not in it. */
const MANY = 10;
function topics(names: string[], side: Side): string {
  const rest = CATEGORIES.map(([id, name]) => (side === 'response' && id === 'P1' ? '' : name)).filter((n) => n && !names.includes(n));
  return names.length < MANY ? names.join(', ') : rest.length ? `all topics but ${rest.join(', ')}` : 'all topics';
}

/** What a change of the categories does to apps that are live. */
export function guardrailEffects(before: Guardrails, after: Guardrails): { lines: string[]; blocks: boolean } {
  type Test = (old: Verdict | undefined, now: Verdict | undefined) => boolean;
  const names = (side: Side, test: Test) => [...new Set([...Object.keys(before[side]), ...Object.keys(after[side])])].filter((k) => test(before[side][k], after[side][k])).map((k) => CATEGORY[k] ?? k);
  /** The categories of both sides. One that changes only in one of them says so. */
  const both = (test: Test) => { const p = names('prompt', test), r = names('response', test); if (p.length >= MANY || r.length >= MANY) return [p.length && `${topics(p, 'prompt')} in prompts`, r.length && `${topics(r, 'response')} in answers`].filter(Boolean).join(', and '); return [...p.map((n) => (r.includes(n) ? n : `${n} in prompts`)), ...r.filter((n) => !p.includes(n)).map((n) => `${n} in answers`)].join(', '); };
  const lines: string[] = [], was = guardrailsBody(before), is = guardrailsBody(after);
  if (!is) return { lines: ['Prompts and answers are not checked any more. The choices that you made here are lost.'], blocks: false };
  const newly = { prompt: names('prompt', (o, n) => o !== 'BLOCK' && n === 'BLOCK'), response: names('response', (o, n) => o !== 'BLOCK' && n === 'BLOCK') };
  if (newly.prompt.length) lines.push(`Prompts are refused, and the app gets error 2016, if Cloudflare finds: ${topics(newly.prompt, 'prompt')}.`);
  if (newly.response.length) lines.push(`Answers are held back, and the app gets error 2017, if Cloudflare finds: ${topics(newly.response, 'response')}. The provider still charges for them.`);
  const less = both((o, n) => o === 'BLOCK' && n !== 'BLOCK'), marks = both((o, n) => !o && n === 'FLAG'), off = both((o, n) => o === 'FLAG' && !n);
  if (less) lines.push(`Not blocked any more: ${less}.`);
  if (marks) lines.push(`Only marked in the logs: ${marks}.`);
  if (off) lines.push(`Not looked for any more: ${off}.`);
  if (!was) lines.push('Every request takes about half a second longer, and the checks are charged as requests to Workers AI.');
  if (newly.prompt.length || newly.response.length) lines.push('If Cloudflare cannot run a check, the request is refused as well.');
  if (!chosen(before.response).length && chosen(after.response).length) lines.push('Apps that read answers word by word get them in one piece. At the address for all models they are checked, but never held back.');
  return { lines, blocks: newly.prompt.length + newly.response.length > 0 };
}

/* ---------- Sensitive data ---------- */

export interface DlpRule { id: string; enabled: boolean; action: Verdict; check: ('REQUEST' | 'RESPONSE')[]; profiles: string[] }
/** Older gateways have one rule for everything, newer ones a list. */
export type Dlp = { enabled: boolean; action: Verdict; profiles: string[]; policies?: undefined } | { enabled: boolean; policies: DlpRule[]; action?: undefined };
export const isOldDlp = (dlp?: Dlp | null): dlp is Extract<Dlp, { profiles: string[] }> => !!dlp && !dlp.policies && !!dlp.action;
export const rulesOf = (dlp?: Dlp | null): DlpRule[] => (dlp?.policies ?? []);
/** The old rule in the newer form. It looked at prompts and answers. */
export const toRules = (dlp: Extract<Dlp, { profiles: string[] }>): Dlp => ({ enabled: dlp.enabled, policies: [{ id: 'everything', enabled: true, action: dlp.action, check: ['REQUEST', 'RESPONSE'], profiles: dlp.profiles }] });
export function dlpProblem(rule: DlpRule, others: DlpRule[]): string | null {
  if (!rule.id.trim()) return 'Enter a name for the rule.';
  if (others.some((r) => r.id === rule.id.trim())) return 'Another rule has this name.';
  if (!rule.profiles.length) return 'Choose at least one profile.';
  if (!rule.check.length) return 'Choose prompts, answers or both.';
  return null;
}
/** What a rule does to apps, in full sentences. */
export function dlpEffects({ action, check, profiles }: Pick<DlpRule, 'action' | 'check' | 'profiles'>, names: Record<string, string>): string[] {
  const what = join(profiles.map((id) => names[id] ?? id), 'or'), out: string[] = [];
  if (action === 'BLOCK') {
    if (check.includes('REQUEST')) out.push(`Prompts in which Cloudflare finds ${what} are refused with status 400 and do not reach the provider.`);
    if (check.includes('RESPONSE')) out.push(`Answers in which it finds ${check.includes('REQUEST') ? 'such data' : what} are replaced with an error. The provider still charges for them.`);
  } else out.push(`${check.length > 1 ? 'Prompts and answers' : check[0] === 'REQUEST' ? 'Prompts' : 'Answers'} with ${what} get through and are marked in the logs.`);
  if (check.includes('RESPONSE')) out.push('Apps that read answers word by word wait until the whole answer is there. Answers from the cache are not checked again.');
  return out;
}

/* ---------- Provider keys ---------- */

export interface AwsRole { role_arn: string; sts_region: string; identity_tracking: boolean; source_identity: 'uuid' | 'email'; oidc_issuer: string; oidc_audience: string; oidc_subject: string; role_session_name: string }
export interface ProviderKey {
  id: string;
  alias: string;
  provider_slug: string;
  default_config: boolean;
  secret_preview: string;
  last_used_at: string | null;
  modified_at: string;
  rate_limit?: number;
  rate_limit_period?: number;
  aws_role?: AwsRole;
}
export const STANDARD = 'default';
/** Only what the page shows, and never more of the key than its end, whatever Cloudflare sends. */
export function readKey(k: ProviderKey): ProviderKey {
  const { id, alias, provider_slug, default_config, last_used_at, modified_at, rate_limit, rate_limit_period, aws_role } = k;
  return { id, alias, provider_slug, default_config, last_used_at: last_used_at ?? null, modified_at, rate_limit, rate_limit_period, aws_role, secret_preview: preview(k.secret_preview) };
}
/** Cloudflare notes only the day on which a key was used, in UTC, and none for keys that were last used before it began to. */
export const lastUsed = (day: string | null, now = Date.now()) => (!day ? 'Not noted' : day.slice(0, 10) === new Date(now).toISOString().slice(0, 10) ? 'Today' : dayText(day));
export function preview(text: string | null | undefined): string {
  const end = /[^*\u2022.\u2026xX\s]{1,4}$/.exec(text ?? '')?.[0] ?? '';
  return `\u2022\u2022\u2022\u2022${end && (text ?? '').length > 6 ? ` ${end}` : ''}`;
}

/** What has to be entered for a provider. Most have one key. */
export type SecretKind = 'key' | 'aws' | 'google';
export const secretKind = (provider: string): SecretKind => (provider === 'aws-bedrock' ? 'aws' : provider === 'google-vertex-ai' ? 'google' : 'key');
export interface SecretForm { key: string; accessKey: string; secretKey: string; region: string }
export const NO_SECRET: SecretForm = { key: '', accessKey: '', secretKey: '', region: '' };
/** The text that Cloudflare stores. Throws an explanation, which never repeats what was entered. */
export function secretText(provider: string, form: SecretForm): string {
  const kind = secretKind(provider), key = form.key.trim(), region = form.region.trim();
  if (kind === 'aws') {
    const id = form.accessKey.trim(), secret = form.secretKey.trim();
    if (!id || !secret) throw new Error('Enter the access key ID and the secret access key.');
    if (/\s/.test(id + secret)) throw new Error('A key contains no spaces.');
    if (!/^[a-z]{2}(-[a-z]+)+-\d{1,2}$/.test(region)) throw new Error('Enter the region of AWS, for example us-east-1.');
    return JSON.stringify({ accessKeyId: id, secretAccessKey: secret, region });
  }
  if (!key) throw new Error(kind === 'google' ? 'Paste the key file of the service account.' : 'Enter the key.');
  if (kind === 'google') {
    let file: Row;
    try { file = JSON.parse(key); } catch { throw new Error('This is not a key file. Paste the whole JSON file of the service account.'); }
    if (typeof file !== 'object' || file === null || !file.private_key || !file.client_email) throw new Error('This is not the key file of a service account. It must contain “private_key” and “client_email”.');
    if (!/^[a-z]+(-[a-z]+)*-?[a-z]*\d*$/.test(region)) throw new Error('Enter the region of Google Cloud, for example us-central1.');
    return JSON.stringify({ ...file, region });
  }
  if (/^bearer\s/i.test(key)) throw new Error('Leave out the word Bearer. Only the key itself is stored.');
  if (/\s/.test(key)) throw new Error('A key contains no spaces or line breaks.');
  return key;
}
export const aliasProblem = (alias: string) => (!alias ? 'Enter a name for the key.' : !/^[A-Za-z0-9](?:[A-Za-z0-9_-]{0,62}[A-Za-z0-9])?$/.test(alias) ? 'Use letters, digits, hyphens and underscores for the name of the key.' : null);
export const roleProblem = (arn: string, region: string) => (!/^arn:aws:iam::\d{12}:role\/[\w+=,.@/-]{1,512}$/.test(arn) ? 'Enter the whole ARN of the role, for example arn:aws:iam::123456789012:role/ai-gateway.' : !/^[a-z]{2}(?:-[a-z]+)+-\d{1,2}$/.test(region) ? 'Enter a region of AWS, for example us-east-1.' : null);
/** The trust policy that lets Cloudflare use a role in AWS. */
export function trustPolicy({ role_arn, oidc_issuer, oidc_audience, oidc_subject, role_session_name }: AwsRole): string {
  const host = oidc_issuer.replace(/^https:\/\//, ''), account = role_arn.split(':')[4];
  return JSON.stringify({ Version: '2012-10-17', Statement: [{ Effect: 'Allow', Principal: { Federated: `arn:aws:iam::${account}:oidc-provider/${host}` }, Action: 'sts:AssumeRoleWithWebIdentity', Condition: { StringEquals: { [`${host}:aud`]: oidc_audience, [`${host}:sub`]: oidc_subject, 'sts:RoleSessionName': role_session_name } } }] }, null, 2);
}

/** What stops working when a key is deleted. */
export function deleteKeyText(key: ProviderKey, gateway: Pick<Gateway, 'byok_only'>, name: string): string {
  const what = key.aws_role ? 'Slopflare cannot show the role again, but you find it in AWS.' : 'Cloudflare deletes the key from Secrets Store as well. It cannot be shown or brought back, so you need it from the provider if you want to add it again.';
  if (key.alias !== STANDARD) return `Apps that ask for the key “${key.alias}” of ${name} fail at once. ${what}`;
  return `Requests to ${name} that bring no key of their own lose this one at once. ${gateway.byok_only ? 'This gateway only allows your own keys, so they fail.' : 'Where Cloudflare sells the models of this provider, they are paid with the credits of your account from then on. All others fail.'} ${what}`;
}

export interface KeyTest { status: 'valid' | 'invalid' | 'error'; httpStatus: number | null; reason?: string }
export function testText({ status, httpStatus, reason }: KeyTest, name: string): string {
  if (status === 'valid') return `${name} accepts the key.`;
  if (status === 'invalid') return `${name} refuses the key. Replace it with one that is valid.`;
  const code = httpStatus ? ` with status ${httpStatus}` : '';
  return { unsupported_provider: `Cloudflare cannot test keys of ${name}. It may still work.`, missing_secret: 'The key is missing in Secrets Store. Replace it to store it again.', permission_denied: `${name} answered${code}. The key may be valid but not allowed to list models.`, request_failed: `${name} could not be reached, so this says nothing about the key.` }[reason ?? ''] ?? `${name} answered${code || ' with an error'}, so this says nothing about the key.`;
}

/** Custom providers appear beside the known ones, under the name that a gateway stores their keys with. */
export interface CustomProvider { id: string; name: string; slug: string; base_url: string; enable?: boolean; description?: string }
export const keySlug = (p: CustomProvider, gateway: Row) => (gateway.secret_name_format === 'internal_id' ? p.id : `custom-${p.slug}`);
export function nameOfProvider(slug: string, custom: CustomProvider[] = []): string {
  const own = custom.find((p) => p.id === slug || `custom-${p.slug}` === slug);
  return own?.name ?? providerName(slug);
}

/* ---------- Domains ---------- */

export interface CustomDomain { hostname: string; status: 'initializing' | 'pending_dcv' | 'active' | 'blocked' | 'error'; created_at: number; modified_at: number; cname_target?: string }
export const DOMAIN_STATUS: Record<CustomDomain['status'], [label: string, text: string]> = {
  active: ['Works', ''],
  initializing: ['Starting', 'Cloudflare is setting it up.'],
  pending_dcv: ['Waiting for DNS', 'It starts as soon as its DNS record leads to the gateway.'],
  blocked: ['Blocked', 'Cloudflare does not allow this hostname.'],
  error: ['Error', 'Cloudflare could not set it up. Remove it and add it again.'],
};
/** The addresses that apps use in place of those of Cloudflare. */
export const domainAddresses = (hostname: string): [label: string, address: string][] => [['All models', `https://${hostname}/v1`], ['A single provider, for example OpenAI', `https://${hostname}/openai/v1`]];
/** Why a hostname cannot be used, given the records that it already has. */
export function recordConflict(records: { type: string; name: string; content: string }[], hostname: string): string | null {
  const found = records.filter((r) => r.name.toLowerCase() === hostname && ['A', 'AAAA', 'CNAME', 'NS'].includes(r.type));
  return found.length ? `${hostname} already leads somewhere else: ${found.map((r) => `${r.type} ${r.content}`).join(', ')}. Choose another name, or delete that DNS record first.` : null;
}

/* ---------- Policies ---------- */

export type Period = 'hourly' | 'daily' | 'weekly' | 'monthly';
export type PolicyAction =
  | { type: 'no-limit' }
  | { type: 'block'; except?: boolean }
  | { type: 'limit'; amount: number; technique: 'fixed' | 'sliding' | 'named-interval'; period?: Period; window?: number; alerts?: { percentage: number }[] };
export interface Policy {
  id: string;
  name: string;
  enabled: boolean;
  actor: string;
  resource: { models?: string[]; providers?: string[] };
  condition: string;
  action: PolicyAction;
  created_at?: string;
  modified_at?: string;
}
export type PolicyBody = Pick<Policy, 'name' | 'enabled' | 'actor' | 'resource' | 'condition' | 'action'>;
export const PERIODS: [Period, string, string][] = [['hourly', 'Every hour', 'hour'], ['daily', 'Every day', 'day'], ['weekly', 'Every week', 'week'], ['monthly', 'Every month', 'month']];

/** The people that a form can name. Everything else is written as Cloudflare's own expression. */
export type Who = 'all' | 'each' | 'user' | 'domain' | 'label' | 'own';
export const WHO: [Who, string][] = [['all', 'Everyone'], ['each', 'Every user for themselves'], ['user', 'One user'], ['domain', 'Everybody of a mail domain'], ['label', 'Every value of a label'], ['own', 'Something else']];
export interface PolicyForm {
  name: string;
  enabled: boolean;
  who: Who;
  /** The mail address, the domain, the label, or what stands for the budget. */
  person: string;
  condition: string;
  what: 'all' | 'providers' | 'models';
  models: string;
  providers: string[];
  action: 'limit' | 'no-limit' | 'block' | 'except';
  amount: string;
  every: Period | 'sliding' | 'fixed';
  window: string;
  alerts: string;
}
export const NEW_POLICY: PolicyForm = { name: '', enabled: true, who: 'all', person: '', condition: '', what: 'all', models: '', providers: [], action: 'limit', amount: '', every: 'monthly', window: '3600', alerts: '' };

const quoted = (text: string) => JSON.stringify(text);
const USER = 'user:{cf.user.email}', ALL = 'company:all';
const list = (text: string) => [...new Set(text.split(/[\n,]/).map((s) => s.trim()).filter(Boolean))];

/** Throws an explanation if something is missing. */
export function policyBody(f: PolicyForm): PolicyBody {
  const name = f.name.trim(), person = f.person.trim(), more = f.condition.trim();
  if (!name) throw new Error('Enter a name.');
  let actor = ALL, own = '';
  if (f.who === 'each') actor = USER;
  if (f.who === 'user') {
    if (!/^[^\s@]+@[^\s@]+$/.test(person)) throw new Error('Enter the mail address of the user.');
    [actor, own] = [USER, `cf.user.email == ${quoted(person)}`];
  }
  if (f.who === 'domain') {
    const domain = person.replace(/^@/, '').toLowerCase();
    if (!/^[^\s@/]+\.[^\s@/]+$/.test(domain)) throw new Error('Enter the domain of the mail addresses, for example example.com.');
    [actor, own] = [`domain:${domain}`, `cf.user.email.endsWith(${quoted(`@${domain}`)})`];
  }
  if (f.who === 'label') {
    const key = person.replace(/^metadata\./, '');
    if (!/^[A-Za-z_]\w*$/.test(key)) throw new Error('Enter the label, for example team. It can contain letters, digits and underscores.');
    actor = `${key}:{metadata.${key}}`;
  }
  if (f.who === 'own') {
    if (!person) throw new Error('Enter what the budget is counted for.');
    if ((person.match(/\{/g)?.length ?? 0) !== (person.match(/\}/g)?.length ?? 0)) throw new Error('Every { needs a } in what the budget is counted for.');
    actor = person;
  }
  const condition = own && more ? `${own} && (${more})` : own || more || 'true';
  const models = list(f.models), resource: Policy['resource'] = {};
  if (f.what === 'models') {
    if (!models.length) throw new Error('Enter at least one model.');
    resource.models = models;
    if (f.providers.length > 1) throw new Error('With single models, choose one provider at most.');
  }
  if (f.what === 'providers' && !f.providers.length) throw new Error('Choose at least one provider.');
  if (f.what !== 'all' && f.providers.length) resource.providers = f.providers;
  if (f.action === 'except' && f.what === 'all') throw new Error('Say which models stay allowed.');
  if (f.action !== 'limit') return { name, enabled: f.enabled, actor, resource, condition, action: f.action === 'no-limit' ? { type: 'no-limit' } : { type: 'block', ...(f.action === 'except' ? { except: true } : {}) } };
  const amount = Number(f.amount.trim().replace(/^\$/, ''));
  if (!f.amount.trim() || !(amount > 0)) throw new Error('Enter an amount in US dollars, more than 0.');
  if (f.every === 'sliding' || f.every === 'fixed') {
    const window = Number(f.window);
    if (!Number.isInteger(window) || window <= 0) throw new Error('Enter the time in whole seconds.');
    return { name, enabled: f.enabled, actor, resource, condition, action: { type: 'limit', amount, technique: f.every, window } };
  }
  const alerts = list(f.alerts.replace(/%/g, '')).map(Number);
  if (alerts.some((n) => !Number.isInteger(n) || n < 1 || n > 100)) throw new Error('Alerts are whole numbers from 1 to 100, separated by commas.');
  if (alerts.length > 5) throw new Error('There can be 5 alerts at most.');
  return { name, enabled: f.enabled, actor, resource, condition, action: { type: 'limit', amount, technique: 'named-interval', period: f.every, ...(alerts.length ? { alerts: alerts.sort((a, b) => a - b).map((percentage) => ({ percentage })) } : {}) } };
}

const plainBody = ({ name, enabled, actor, resource, condition, action }: PolicyBody): unknown => [name, enabled, actor, resource.models ?? null, resource.providers ?? null, condition, Object.entries(action).filter(([, v]) => v !== undefined && !(Array.isArray(v) && !v.length)).sort(([a], [b]) => (a < b ? -1 : 1))];
export const samePolicy = (a: PolicyBody, b: PolicyBody) => JSON.stringify(plainBody(a)) === JSON.stringify(plainBody(b));

/** The form for a policy, or null if the form would lose something. */
export function policyForm(p: PolicyBody): PolicyForm | null {
  const { action } = p, f: PolicyForm = { ...NEW_POLICY, name: p.name, enabled: p.enabled, condition: p.condition === 'true' ? '' : p.condition };
  const rest = (own: string) => (p.condition === own ? '' : p.condition.startsWith(`${own} && (`) && p.condition.endsWith(')') ? p.condition.slice(own.length + 5, -1) : null);
  const mail = /^cf\.user\.email == ("(?:[^"\\]|\\.)*")/.exec(p.condition), end = /^cf\.user\.email\.endsWith\(("@(?:[^"\\]|\\.)*")\)/.exec(p.condition), found = mail ?? end, more = found && rest(found[0]);
  const label = /^(\w+):\{metadata\.\1\}$/.exec(p.actor);
  const read = (text: string) => { try { return JSON.parse(text) as string; } catch { return ''; } };
  if (mail && more !== null && p.actor === USER) Object.assign(f, { who: 'user', person: read(mail[1]), condition: more });
  else if (end && more !== null && p.actor === `domain:${read(end[1]).slice(1)}`) Object.assign(f, { who: 'domain', person: read(end[1]).slice(1), condition: more });
  else if (p.actor === ALL) f.who = 'all';
  else if (p.actor === USER) f.who = 'each';
  else if (label) Object.assign(f, { who: 'label', person: label[1] });
  else Object.assign(f, { who: 'own', person: p.actor });
  f.what = p.resource.models?.length ? 'models' : p.resource.providers?.length ? 'providers' : 'all';
  f.models = (p.resource.models ?? []).join('\n');
  f.providers = p.resource.providers ?? [];
  if (action.type === 'limit') Object.assign(f, { action: 'limit', amount: String(action.amount), every: action.technique === 'named-interval' ? action.period : action.technique, window: String(action.window ?? NEW_POLICY.window), alerts: (action.alerts ?? []).map((a) => a.percentage).join(', ') });
  else f.action = action.type === 'no-limit' ? 'no-limit' : action.except ? 'except' : 'block';
  try { return samePolicy(policyBody(f), p) ? f : null; } catch { return null; }
}
/** A policy that somebody wrote as JSON. Throws an explanation. */
export function policyFromJson(text: string): PolicyBody {
  let p: Row;
  try { p = JSON.parse(text); } catch (e) { throw new Error(`This is not valid JSON. ${(e as Error).message}`); }
  if (typeof p !== 'object' || p === null || Array.isArray(p)) throw new Error('Enter one policy, starting with { and ending with }.');
  const missing = ['name', 'actor', 'resource', 'condition', 'action'].filter((k) => p[k] === undefined);
  if (missing.length) throw new Error(`This is missing: ${missing.join(', ')}.`);
  if (typeof p.name !== 'string' || typeof p.actor !== 'string' || typeof p.condition !== 'string' || !p.name.trim() || !p.condition.trim()) throw new Error('“name”, “actor” and “condition” must be texts. Use "true" as the condition to match every request.');
  if (typeof p.action !== 'object' || !['no-limit', 'block', 'limit'].includes(p.action?.type)) throw new Error('The “type” in “action” must be limit, no-limit or block.');
  if (p.action.type === 'limit' && !(p.action.amount > 0)) throw new Error('The “amount” in “action” must be more than 0.');
  if (typeof p.resource !== 'object' || p.resource === null) throw new Error('“resource” must be an object. Use {} for all models.');
  if (p.resource.models?.length && p.resource.providers && p.resource.providers.length !== 1) throw new Error('With “models”, “providers” must name exactly one provider.');
  const extra = Object.keys(p).filter((k) => !['name', 'enabled', 'actor', 'resource', 'condition', 'action'].includes(k));
  if (extra.length) throw new Error(`A policy has no ${extra.map((k) => `“${k}”`).join(', ')}.`);
  return { name: p.name, enabled: p.enabled !== false, actor: p.actor, resource: p.resource, condition: p.condition, action: p.action };
}
/** Only what is different, because each part that is sent replaces the old one as a whole. */
export function policyChanges(old: Policy, next: PolicyBody): Partial<PolicyBody> {
  const same = (k: keyof PolicyBody) => JSON.stringify(k === 'action' || k === 'resource' ? Object.entries(old[k]).sort() : old[k]) === JSON.stringify(k === 'action' || k === 'resource' ? Object.entries(next[k]).sort() : next[k]);
  return Object.fromEntries((['name', 'enabled', 'actor', 'resource', 'condition', 'action'] as const).filter((k) => !same(k)).map((k) => [k, next[k]]));
}

export function whoText(p: Pick<Policy, 'actor' | 'condition'>): string {
  const f = policyForm({ name: 'x', enabled: true, resource: {}, action: { type: 'no-limit' }, actor: p.actor, condition: p.condition }), more = f?.condition ? `, if ${f.condition}` : '';
  if (!f || f.who === 'own') return `${p.actor}${p.condition === 'true' ? '' : `, if ${p.condition}`}`;
  return `${{ all: 'Everyone', each: 'Every user', user: f.person, domain: `Everybody @${f.person}`, label: `Every ${f.person}` }[f.who]}${more}`;
}
export function whatText({ models, providers }: Policy['resource'], names: (slug: string) => string = providerName): string {
  const from = providers?.length ? join(providers.map(names)) : '';
  return models?.length ? `${models.join(', ')}${from ? ` from ${from}` : ''}` : from ? `All models from ${from}` : 'All models';
}
const unit = (a: Extract<PolicyAction, { type: 'limit' }>) => (a.technique === 'named-interval' ? (PERIODS.find(([id]) => id === a.period)?.[2] ?? 'period') : lasting(a.window ?? 0));
export function actionText(a: PolicyAction): string {
  if (a.type === 'no-limit') return 'Allowed without a limit';
  if (a.type === 'block') return a.except ? 'Everything else is blocked' : 'Blocked';
  return `Up to ${usd(a.amount)} ${a.technique === 'sliding' ? `in the last ${unit(a)}` : a.technique === 'fixed' ? `every ${unit(a).replace(/^1 /, '')}` : `per ${unit(a)}`}`;
}
/** Whether everybody shares one budget. Otherwise the sum of all spending says nothing about a single one. */
export const sharesBudget = (p: Policy) => !p.actor.includes('{') || policyForm(p)?.who === 'user';

const allows = (p: Policy) => p.action.type !== 'block';
const fitsAll = (p: Policy) => allows(p) && !p.resource.models?.length && !p.resource.providers?.length && p.condition === 'true' && !p.actor.includes('{');
/** Patterns without a slash. A * does not reach across one, and models are called provider/model, so these fit none of them. */
const flat = ({ models, providers }: Policy['resource']) => (providers?.length ? [] : (models ?? []).filter((m) => !m.includes('/')));
/** A block without a condition stops everything, whoever it names: a request that does not say who sent it is blocked as well. */
const walls = ({ action, condition, resource: { models, providers } }: Policy) => action.type === 'block' && condition === 'true' && !providers?.length
  // The models of Workers AI have two slashes.
  && (action.except ? !!models?.length && flat({ models }).length === models.length : !models?.length || ['*/*', '*/*/*'].every((m) => models.includes(m)));
/** Why no request at all gets through, if that is so. */
function closed(on: Policy[]): { why: string; then: string } | null {
  const wall = on.find(walls);
  return wall ? { why: `“${wall.name}” blocks all models for everyone`, then: 'No other policy can allow them.' } : on.length && !on.some(allows) ? { why: 'no policy that is on allows anything', then: 'Add a policy that allows requests first.' } : null;
}
/** What happens to live requests when the policies change from one list to another. `all` is the danger that everything is refused. */
export function policyEffects(before: Policy[], after: Policy[]): { lines: string[]; stops: boolean; all: boolean } {
  const was = before.filter((p) => p.enabled), is = after.filter((p) => p.enabled), old = new Map(was.map((p) => [p.id, p])), now = new Map(is.map((p) => [p.id, p])), lines: string[] = [];
  let stops = false, all = false;
  if (!is.length) return was.length ? { lines: ['No policy is on any more. Then every request is allowed, without a limit.'], stops, all } : { lines: ['The policy is saved but off, so nothing changes for your apps.'], stops, all };
  const mine = is.filter((p) => { const o = old.get(p.id); return !o || !samePolicy({ ...o, name: '' }, { ...p, name: '' }); });
  const shut = closed(is), shutBefore = !!closed(was);
  if (shut) {
    stops = all = !shutBefore;
    lines.push(`All requests to this gateway ${shutBefore ? 'stay' : 'are'} refused with 403, because ${shut.why}. ${shut.then}`);
  } else if (shutBefore) lines.push(`Requests get through again.${is.some(fitsAll) ? '' : ' Those that fit no policy are still refused with 403.'}`);
  else if (!was.length) {
    const open = is.some(fitsAll);
    stops = !open;
    lines.push(open ? 'This is the first policy that is on. From then on, requests need a policy that allows them. This one fits every request, so nothing is refused until the money is used up.' : `This is the first policy that is on. From then on, every request that fits no policy is refused with 403. Only this still gets through: ${is.filter(allows).map((p) => `${whoText(p)}, with ${whatText(p.resource).replace(/^All/, 'all')}`).join('; ')}.`);
  } else if (!is.some(fitsAll) && (was.some((p) => allows(p) && !now.has(p.id)) || mine.some((p) => old.has(p.id)))) {
    stops = true;
    lines.push('Requests that no other policy allows are refused with 403 from then on.');
  }
  for (const p of mine) {
    const { action } = p, who = whoText(p), what = whatText(p.resource);
    if (action.type === 'block' && !shut) {
      stops = true;
      lines.push(`Refused with 403: ${who}, ${action.except ? `everything except ${what}` : what.replace(/^All/, 'all')}. No other policy can allow it.`);
      if (p.condition !== 'true' || p.actor.includes('{')) lines.push('If a request does not say who sent it, such a block applies to it as well.');
    }
    if (flat(p.resource).length) lines.push(`${join(flat(p.resource).map((m) => `“${m}”`))} ${flat(p.resource).length === 1 ? 'does' : 'do'} not fit names with a slash, such as openai/gpt-5. A * only stands for text up to the next slash.`);
    if (action.type === 'limit') lines.push(`${sharesBudget(p) ? `As soon as ${usd(action.amount)} are used up` : `As soon as somebody has used up ${usd(action.amount)}`} ${action.technique === 'sliding' ? `in the last ${unit(action)}` : action.technique === 'fixed' ? `within ${unit(action)}` : `in one ${unit(action)}`}, more requests are refused with 429 until there is room again.${action.technique === 'named-interval' && action.period !== 'hourly' ? ' The time counts in UTC.' : ''} Models without a known price do not count.`);
  }
  lines.push('It can take up to 15 minutes until this applies everywhere.');
  return { lines, stops, all };
}

/** What the policies as they are now do to requests that none of them names. */
export function policyState(policies: Policy[]): { text: string; bad: boolean } {
  const on = policies.filter((p) => p.enabled);
  if (!on.length) return { text: policies.length ? 'No policy is on, so every request is allowed.' : 'Every request is allowed.', bad: false };
  const shut = closed(on);
  if (shut) return { text: `All requests are refused, because ${shut.why}.`, bad: true };
  return { text: on.some(fitsAll) ? 'Every request fits a policy. Blocks count more than anything else, and each budget that fits must have room.' : 'Requests that fit no policy are refused with 403. Blocks count more than anything else, and each budget that fits must have room.', bad: false };
}
/** When a budget of the calendar starts again. All of them count in UTC, and weeks start on Monday. */
export function nextReset(period: Period, now = Date.now()): number {
  const d = new Date(now), [y, m, day] = [d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()];
  return period === 'hourly' ? Date.UTC(y, m, day, d.getUTCHours() + 1) : period === 'daily' ? Date.UTC(y, m, day + 1) : period === 'weekly' ? Date.UTC(y, m, day + ((8 - d.getUTCDay()) % 7 || 7)) : Date.UTC(y, m + 1, 1);
}

export interface PolicyUsage { start: string; end: string; total_cost: number; total_requests: number; usage_by_dimension: Record<string, { value: string; cost: number; requests: number }[]> }
export interface Simulated { allowed: boolean; reason?: 'blocked' | 'limit_exceeded'; budgets?: { actor: string; exceeded: boolean; limit: number; policy_name: string; spent: number }[] }
export function simulatedText({ allowed, reason, budgets = [] }: Simulated): string {
  if (allowed) return budgets.length ? `Allowed. It counts towards ${join(budgets.map((b) => `“${b.policy_name}” (${usd(b.limit)})`))}.` : 'Allowed, without a budget.';
  if (reason === 'limit_exceeded') return `Refused with 429, because ${join(budgets.filter((b) => b.exceeded).map((b) => `“${b.policy_name}”`)) || 'a budget'} is used up.`;
  return 'Refused with 403. A policy blocks it, or no policy allows it.';
}
/** "team: support" on each line, as the labels of a request. */
export function readLabels(text: string): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const line of text.split('\n').map((l) => l.trim()).filter(Boolean)) {
    const at = line.indexOf(':'), key = line.slice(0, at).trim(), value = line.slice(at + 1).trim();
    if (at < 1 || !key || !value) throw new Error('Write one label per line, for example team: support.');
    out[key] = value === 'true' ? true : value === 'false' ? false : /^-?\d+(\.\d+)?$/.test(value) ? Number(value) : value;
  }
  if (Object.keys(out).length > 10) throw new Error('A request can have 10 labels at most.');
  return out;
}

/* ---------- Aliases ---------- */

export interface AliasModel { model: string; providers?: string[] }
export interface Alias { id: string; name: string; models: AliasModel[]; routing?: { algorithm?: 'preferred' | 'smart'; mode?: 'cost' | 'best' } | null; created_at?: number; updated_at?: number }
export const MOST_ALIASES = 100;
export function aliasError(name: string, models: AliasModel[], others: string[]): string | null {
  if (!/^[a-z0-9]+(?:[._-][a-z0-9]+)*$/.test(name) || name.length > 64) return 'Use lowercase letters and digits for the name, with single dots, hyphens or underscores between them.';
  if (others.includes(name)) return 'Another alias of this gateway has this name.';
  const ids = models.map((m) => m.model.trim());
  if (!ids.length || ids.some((m) => !m)) return 'Choose a model in every line.';
  if (ids.some((m) => m.startsWith('custom/') || m.startsWith('dynamic/'))) return 'An alias cannot lead to another alias or to a dynamic route.';
  if (ids.some((m) => !m.includes('/'))) return 'Write a model with its provider, for example openai/gpt.';
  if (ids.some((m) => m.length > 256)) return 'The name of a model is too long.';
  if (new Set(ids).size < ids.length) return 'A model is in the list twice.';
  if (ids.length > 50) return 'An alias can have 50 models at most.';
  return null;
}
/** Closed objects at Cloudflare, so nothing else may be sent. Providers can only be set outside of this form, and stay. */
export const aliasBody = (name: string, models: AliasModel[], routing: Alias['routing']) => ({ name, models: models.map((m) => ({ model: m.model.trim(), ...(m.providers?.length ? { providers: m.providers } : {}) })), ...(routing && Object.keys(routing).length ? { routing } : {}) });
export const routingText = (r: Alias['routing']) => (r?.algorithm === 'smart' ? `Cloudflare chooses${r.mode === 'cost' ? ', cheap ones first' : r.mode === 'best' ? ', good ones first' : ''}` : 'The first one that answers');

/* ---------- Credits ---------- */

export interface Balance {
  /** In cents, also parts of them. Below zero, credits were used that are not paid yet. */
  balance: number;
  has_default_payment_method?: boolean;
  payment_method?: { brand?: string; last4?: string } | null;
  topup_config?: { amount?: number | null; threshold?: number | null; error?: string | null; disabledReason?: string | null; lastFailedAt?: number | null } | null;
}
/** Cents as an amount. Less than a cent is shown as such. */
export const cents = (n: number | null | undefined, currency = 'usd') => (n === null || n === undefined ? '\u2013' : new Intl.NumberFormat('en-US', { style: 'currency', currency: /^[a-z]{3}$/i.test(currency) ? currency.toUpperCase() : 'USD' }).format(n / 100));
export function topUp(b: Balance): { on: boolean; text: string; problem?: string } {
  const c = b.topup_config, on = !!c?.amount && !!c.threshold;
  const problem = c?.error || c?.disabledReason ? `The last automatic payment failed${c.disabledReason ? `: ${c.disabledReason.replaceAll('_', ' ')}` : ''}. Look at it in the dashboard, because requests stop when the credits are used up.` : undefined;
  return { on, text: on ? `Below ${cents(c!.threshold)}, Cloudflare buys ${cents(c!.amount)} more` : 'Requests that need credits fail when they are used up', problem };
}
/** How long the credits last if spending goes on like this. Null if nothing useful can be said. */
export function lastsFor(balance: number, spent: number, days: number): string | null {
  if (balance <= 0 || spent <= 0 || days <= 0) return null;
  const left = balance / 100 / (spent / days);
  return left > 365 ? 'more than a year' : left < 1 ? 'less than a day' : `about ${plural(Math.round(left), 'day')}`;
}
export interface Spent { aggregated_value: number; start_time: number; end_time: number }
/** `id` is the number that stands on the invoice. */
export interface Invoice { id: string | null; status: string | null; amount_due: number; amount_paid: number; amount_remaining: number; currency: string; created?: number; description: string | null; invoice_pdf: string | null; invoice_origin?: 'auto' | 'manual' }
export interface InvoicePreview { amount_due: number; currency: string; period_start: number; period_end: number; status?: string; invoice_lines: { amount: number; description: string | null }[] }
export const INVOICE_STATUS: Record<string, [label: string, badge: string]> = { paid: ['Paid', 'paid'], open: ['Open', 'pending'], draft: ['Draft', 'unknown'], void: ['Cancelled', 'cancelled'], uncollectible: ['Not paid', 'failed'] };

/* ---------- Prices of custom providers ---------- */

export interface Price { id: string; account_provider_id: string; model: string; model_rule: 'equals' | 'starts-with' | 'contains'; cost_in?: number; cost_out?: number; cost_type?: string; enable?: boolean; token_pricing?: string; modified_at?: string }
/** Cloudflare puts the rule and the kind of cost back to its own first choice if a change leaves them out. */
export const priceChange = ({ model_rule, cost_type }: Price, change: Partial<Price>): Partial<Price> => ({ model_rule, ...(cost_type && { cost_type }), ...change });
export const RULES: [Price['model_rule'], string][] = [['equals', 'Exactly this model'], ['starts-with', 'Models that start with'], ['contains', 'Models that contain']];
/** Cloudflare counts per token, people per million. Rounded where the computer cannot count exactly. */
export const perMillion = (n: number | null | undefined) => (n === null || n === undefined ? '' : String(Number((n * 1e6).toPrecision(10))));
export const perToken = (text: string) => Number((Number(text) / 1e6).toPrecision(10));
export function priceProblem(model: string, input: string, output: string): string | null {
  if (!model.trim()) return 'Enter the name of the model, or a part of it.';
  if ([input, output].some((v) => v.trim() !== '' && !(Number(v) >= 0))) return 'Prices are numbers such as 0.25, and not below 0.';
  if (!input.trim() && !output.trim()) return 'Enter at least one price.';
  return null;
}
