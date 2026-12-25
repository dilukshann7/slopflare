import { ACTIONS, PHASES } from '../data/phases.ts';
import { zoneFor } from './tunnel.ts';

/** One step of a trace as Cloudflare returns it. Steps contain other steps. */
export interface Step {
  step_name?: string;
  /** Name for people, which only some steps have. */
  public_name?: string;
  type?: string;
  name?: string;
  kind?: string;
  description?: string;
  action?: string;
  action_parameters?: unknown;
  expression?: string;
  matched?: boolean;
  /** What the cache files the answer under. */
  cache?: { key?: unknown; key_string?: string } | null;
  trace?: Step[] | null;
}

export interface TraceResult {
  status_code?: number;
  trace?: Step[] | null;
}

/** A page of this app: a part of a domain, or a page of the account. */
export type Target = { zone: [tab: string, part: string] } | { page: string[] };

export interface TraceNode {
  id: string;
  title: string;
  /** Where the step comes from, in a few words. */
  origin?: string;
  /** Matched itself, or holds a step that did. */
  hit: boolean;
  matched: boolean;
  rule: boolean;
  action?: string;
  expression?: string;
  parameters?: string;
  cacheKey?: string;
  /** The parts of the cache key. */
  cache?: string;
  target?: { label: string; to: Target };
  steps: TraceNode[];
}

/* ---------- The request ---------- */

export const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];
export const hasBody = (method: string) => ['POST', 'PUT', 'PATCH'].includes(method);
/** Can change something on the server that gets the request. */
export const canChange = (method: string) => !['GET', 'HEAD', 'OPTIONS'].includes(method);

export interface TraceForm {
  url: string;
  method: string;
  country: string;
  headers: string;
  cookies: string;
  body: string;
  bot: string;
  skipChallenge: boolean;
  /** Also sends the request to the server behind Cloudflare. */
  send: boolean;
}
export const EMPTY: TraceForm = { url: '', method: 'GET', country: '', headers: '', cookies: '', body: '', bot: '', skipChallenge: false, send: false };

function pairs(text: string, sign: ':' | '=', what: string): Record<string, string> | string {
  const out: Record<string, string> = {}, seen = new Set<string>();
  for (const line of text.split('\n').map((l) => l.trim()).filter(Boolean)) {
    const at = line.indexOf(sign), name = line.slice(0, Math.max(at, 0)).trim();
    if (at < 1) return `Write each ${what} as name${sign === ':' ? ': ' : '='}value. This line has no name or no “${sign}”: ${line}`;
    if (/[^\w!#$%&'*+.^`|~-]/.test(name)) return `“${name}” is not a name for a ${what}.`;
    // The request takes every name once, so a second value would replace the first without a word.
    const id = sign === ':' ? name.toLowerCase() : name;
    if (seen.has(id)) return `The ${what} “${name}” is listed twice.`;
    seen.add(id);
    out[name] = line.slice(at + 1).trim();
  }
  return out;
}

/** The longest domain that the address belongs to. */
export function zoneOf<T extends { name: string }>(url: string, zones: T[]): T | undefined {
  if (!URL.canParse(url)) return undefined;
  return zoneFor(new URL(url).hostname, zones);
}

export const withScheme = (text: string) => (/^[a-z][a-z\d+.-]*:\/\//i.test(text.trim()) || !text.trim() ? text.trim() : `https://${text.trim()}`);

/** The request for a trace, or what is wrong with the form. */
export function traceBody(form: TraceForm): { body: Record<string, unknown> } | { problem: string } {
  const url = withScheme(form.url);
  if (!url) return { problem: 'Enter an address.' };
  if (!URL.canParse(url) || /\s/.test(url) || !/^https?:$/.test(new URL(url).protocol)) return { problem: 'Enter a full address, such as https://example.com/login.' };
  const headers = pairs(form.headers, ':', 'header'), cookies = pairs(form.cookies, '=', 'cookie');
  if (typeof headers === 'string') return { problem: headers };
  if (typeof cookies === 'string') return { problem: cookies };
  const bot = form.bot.trim();
  if (bot && !(/^\d+$/.test(bot) && Number(bot) >= 1 && Number(bot) <= 99)) return { problem: 'The bot score is a whole number from 1 to 99.' };
  const context = {
    ...(form.country ? { geoloc: { iso_code: form.country } } : {}),
    ...(bot ? { bot_score: Number(bot) } : {}),
    ...(form.skipChallenge ? { skip_challenge: true } : {}),
  };
  return {
    body: {
      url, method: form.method, skip_response: !form.send,
      ...(Object.keys(headers).length ? { headers } : {}),
      ...(Object.keys(cookies).length ? { cookies } : {}),
      ...(Object.keys(context).length ? { context } : {}),
      ...(hasBody(form.method) && form.body ? { body: { plain_text: form.body } } : {}),
    },
  };
}

/* ---------- The answer ---------- */

/** Groups of steps besides the rules of data/phases.ts: how Cloudflare names them, what to call them, and where they are in this app. */
const GROUPS: [RegExp, string, Target?][] = [
  [/^http_request_sanitize$/, 'URL normalization', { zone: ['rules', 'url-normalization'] }],
  [/^http_request_firewall_managed$/, 'Managed rules', { zone: ['security', 'managed'] }],
  [/^http_request_sbfm$/, 'Bots', { zone: ['security', 'bots'] }],
  [/^http_request_snippets$/, 'Snippets', { zone: ['rules', 'snippets'] }],
  [/^http_request_redirect$/, 'Bulk redirects', { page: ['firewall', 'lists'] }],
  [/^http_request_cloud_connector$/, 'Cloud Connector'],
  [/^ddos_l7$/, 'DDoS protection'],
  [/^page_?rules?$/, 'Page rules', { zone: ['rules', 'page-rules'] }],
  [/^workers?(_routes?)?$/, 'Workers', { zone: ['rules', 'routes'] }],
  [/^managed_(transforms?|headers?)$/, 'Managed headers', { zone: ['rules', 'managed-headers'] }],
];
/** Actions that only one kind of rule has, for steps whose group is not named. */
const BY_ACTION: Record<string, string> = { set_cache_settings: 'http_request_cache_settings', set_config: 'http_config_settings', route: 'http_request_origin', compress_response: 'http_response_compression', serve_error: 'http_custom_errors' };

function group(name: string | undefined): { label: string; to?: Target } | undefined {
  const id = name?.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!id) return undefined;
  const phase = PHASES.find((p) => p.phase === id);
  if (phase) return { label: phase.title, to: { zone: [phase.where, phase.id] } };
  const known = GROUPS.find(([pattern]) => pattern.test(id));
  return known && { label: known[1], to: known[2] };
}

const isId = (text: string) => /^[0-9a-f]{32}$|^[0-9a-f-]{36}$/i.test(text);
const sentence = (code: string) => code.replace(/[_-]+/g, ' ').trim().replace(/^./, (c) => c.toUpperCase());
const ofAccount = (kind: string | undefined) => kind === 'root' || kind === 'custom';
const json = (value: unknown) => (value && typeof value === 'object' && Object.keys(value).length ? JSON.stringify(value, null, 2) : undefined);
const KINDS: Record<string, string> = { zone: 'Of this domain', root: 'Of the account', managed: 'From Cloudflare', custom: 'Of the account' };

/** Turns the steps into a tree that people can read. What Cloudflare adds in the future still shows up, under its own name. */
export function readTrace(steps: Step[] | null | undefined, at = '', inherited: { known?: boolean; account?: boolean } = {}): TraceNode[] {
  return (steps ?? []).map((step, i) => {
    const id = `${at}${i}`;
    const rule = step.type === 'rule' || (!!step.action && !!step.expression);
    const own = rule ? undefined : (group(step.step_name) ?? group(step.type) ?? group(step.name));
    // Rules that belong to the whole account are not on the pages of a domain.
    const account = inherited.account || ofAccount(step.kind);
    const guess = rule && !inherited.known ? group(BY_ACTION[step.action ?? '']) : undefined;
    const place = own ?? guess;
    const children = readTrace(step.trace, `${id}.`, { known: inherited.known || !!own, account });
    const named = [step.description, step.name === 'default' ? '' : step.name, step.public_name, step.step_name].find((t) => t && !isId(t));
    const matched = step.matched === true;
    // What matched may all belong to the account. The page of the domain would not show it.
    const hits = (step.trace ?? []).filter((_, n) => children[n].hit);
    const elsewhere = account || (hits.length > 0 && hits.every((s) => ofAccount(s.kind)));
    const title = (!rule && step.public_name) || own?.label || (named ? (named === step.step_name ? sentence(named) : named) : rule ? 'Rule without a name' : step.kind === 'zone' ? 'Rules of this domain' : step.kind === 'root' ? 'Rules of the account' : step.type ? sentence(step.type) : 'Step');
    const { key_string, ...cache } = step.cache ?? {};
    return {
      id, rule, matched, hit: matched || children.some((c) => c.hit), steps: children,
      title, origin: step.kind && !title.startsWith('Rules of th') ? KINDS[step.kind] : undefined,
      action: step.action ? (ACTIONS[step.action] ?? sentence(step.action)) : undefined,
      expression: step.expression || undefined,
      parameters: json(step.action_parameters), cacheKey: key_string || undefined, cache: json(cache.key ?? cache),
      target: place?.to && !(elsewhere && 'zone' in place.to) ? { label: place.label, to: place.to } : undefined,
    };
  });
}

/** Leaves out every branch in which nothing matched. */
export const onlyHits = (nodes: TraceNode[]): TraceNode[] => nodes.filter((n) => n.hit).map((n) => ({ ...n, steps: onlyHits(n.steps) }));

export function countRules(nodes: TraceNode[]): { matched: number; all: number } {
  const sum = { matched: 0, all: 0 };
  for (const node of nodes) {
    if (node.rule) sum.all++;
    if (node.rule && node.matched) sum.matched++;
    const inside = countRules(node.steps);
    sum.all += inside.all;
    sum.matched += inside.matched;
  }
  return sum;
}

const CHALLENGES = [ACTIONS.managed_challenge, ACTIONS.js_challenge, ACTIONS.challenge];
export interface Outcome {
  /** `unexplained`: the status code says that the request did not get through, but no rule in the trace is the reason. */
  kind: 'blocked' | 'challenged' | 'redirected' | 'unexplained' | 'through';
  /** The rule behind it. */
  by?: string;
}

/** What the request meets first that ends it. */
export function outcome(nodes: TraceNode[], skipChallenge: boolean, status?: number): Outcome {
  for (const node of nodes) {
    if (node.rule && node.matched) {
      if (node.action === ACTIONS.block) return { kind: 'blocked', by: node.title };
      if (node.action === ACTIONS.redirect) return { kind: 'redirected', by: node.title };
      if (!skipChallenge && CHALLENGES.includes(node.action ?? '')) return { kind: 'challenged', by: node.title };
    }
    const inside = outcome(node.steps, skipChallenge);
    if (inside.kind !== 'through') return inside;
  }
  return { kind: status && ((status >= 300 && status < 400) || [401, 403, 429].includes(status)) ? 'unexplained' : 'through' };
}
