import type { Row } from './resource';

/**
 * Cloudflare keeps everything of Zaraz in one document per domain, and a change replaces it as a
 * whole. So the app never builds that document itself: it edits a copy, and only the differences go
 * into what Cloudflare has at that moment (`merge`). Properties that are not known here stay.
 */
export interface Rule {
  /** Missing in the trigger that Cloudflare makes. */
  id?: string;
  match?: string;
  op?: string;
  value?: string;
  action?: string;
  settings?: Row;
}

export interface Trigger {
  name: string;
  description?: string;
  loadRules: Rule[];
  excludeRules: Rule[];
  /** Made by Cloudflare. */
  system?: string;
}

export interface Action {
  actionType: string;
  firingTriggers: string[];
  blockingTriggers: string[];
  data: Row;
}

export interface Tool {
  name: string;
  enabled: boolean;
  type?: string;
  component?: string;
  settings: Row;
  defaultFields: Row;
  permissions?: string[];
  blockingTriggers: string[];
  actions?: Record<string, Action>;
  /** What `actions` was before. */
  neoEvents?: Action[];
  defaultPurpose?: string;
  vendorName?: string;
  vendorPolicyUrl?: string;
  [other: string]: unknown;
}

export interface WorkerRef {
  escapedWorkerName: string;
  workerTag: string;
  /** Set by Cloudflare. */
  mutableId?: string;
}

export interface Variable {
  name: string;
  type: 'string' | 'secret' | 'worker';
  value?: string | WorkerRef;
}

type Words = Record<string, string>;

export interface Consent {
  enabled: boolean;
  defaultLanguage?: string;
  hideModal?: boolean;
  tcfCompliant?: boolean;
  companyName?: string;
  companyEmail?: string;
  companyStreetAddress?: string;
  consentModalIntroHTML?: string;
  consentModalIntroHTMLWithTranslations?: Words;
  buttonTextTranslations?: { accept_all: Words; reject_all: Words; confirm_my_choices: Words };
  purposes?: Record<string, { name: string; description: string }>;
  purposesWithTranslations?: Record<string, { name: Words; description: Words; order: number }>;
  [other: string]: unknown;
}

export interface Config {
  tools: Record<string, Tool>;
  triggers: Record<string, Trigger>;
  variables: Record<string, Variable>;
  settings: Row;
  consent?: Consent;
  debugKey?: string;
  [other: string]: unknown;
}

/** The document without its secrets. `hidden` has a fingerprint for each of them, so that a change is still noticed. */
export interface Doc {
  config: Config;
  hidden: Record<string, string>;
}

/* ---------- Secrets ---------- */

const SECRET = /token|secret|passw|credential|authorization|api[-_ ]?key|private[-_ ]?key/i;
const isObject = (v: unknown): v is Row => v !== null && typeof v === 'object';
const isTemplate = (text: string) => /^\s*\{\{[^]*\}\}\s*$/.test(text);

/** Tells two secrets apart. It is only kept in memory. */
function fingerprint(text: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/** Where a hidden value was. */
export const hiddenPath = (...parts: string[]) => parts.join('/');

/** Takes the secrets out, so that they are neither shown nor kept. */
export function hide(raw: Config): Doc {
  const config = structuredClone(raw), hidden: Doc['hidden'] = {};
  const walk = (node: unknown, path: string) => {
    if (!isObject(node)) return;
    for (const [key, value] of Object.entries(node)) {
      if (typeof value === 'string' && value && SECRET.test(key) && !isTemplate(value)) {
        hidden[`${path}/${key}`] = fingerprint(value);
        delete node[key];
      } else walk(value, `${path}/${key}`);
    }
  };
  for (const [id, tool] of Object.entries(config.tools ?? {})) {
    for (const part of ['settings', 'defaultFields'] as const) walk(tool[part], hiddenPath('tools', id, part));
    for (const part of ['actions', 'neoEvents'] as const) for (const [key, action] of Object.entries(tool[part] ?? {})) walk(action.data, hiddenPath('tools', id, part, key, 'data'));
  }
  // Cloudflare leaves these out of most answers, so there is nothing to compare.
  for (const variable of Object.values(config.variables ?? {})) if (variable.type === 'secret') delete variable.value;
  return { config, hidden };
}

/** What an export without secrets leaves out. */
export function leftOut({ config, hidden }: Doc): { variables: string[]; tools: string[] } {
  return {
    variables: Object.values(config.variables ?? {}).filter((v) => v.type === 'secret').map((v) => v.name),
    tools: [...new Set(Object.keys(hidden).map((path) => config.tools[path.split('/')[1]]?.name ?? ''))].filter(Boolean),
  };
}

/** Adds the values of private variables, which the document that is edited comes without, from the published one. */
export function addSecrets(config: Config, published: Config): void {
  for (const [id, variable] of Object.entries(config.variables ?? {})) {
    const known = published.variables?.[id];
    if (variable.type === 'secret' && known?.type === 'secret' && typeof known.value === 'string' && known.value) variable.value = known.value;
  }
}

export const hasSecrets = (config: Config) => Object.values(config.variables ?? {}).some((v) => v.type === 'secret');

const withoutValue = (config: Config) => Object.values(config.variables ?? {}).filter((v) => v.type === 'secret' && !v.value).map((v) => v.name);

/** Why this document must not go to Cloudflare, which wants the value of every private variable. Several can only be entered in a draft, because each change enters one. */
export function secretsProblem(before: Config, next: Config): string | undefined {
  const left = withoutValue(next), old = withoutValue(before), names = old.length > left.length ? old : left, one = names.length === 1;
  if (!left.length) return undefined;
  return `Cloudflare has no published value for the private ${one ? 'variable' : 'variables'} ${listed(names)}, but needs it with every change. Nothing was saved. ${one ? 'Under Variables, enter its value again or delete it first.' : 'Choose “Draft first” above, enter their values again under Variables, and publish.'}`;
}

/* ---------- Comparing and changing ---------- */

/** The same text for the same content: neither the order of properties nor null counts. */
const stable = (value: unknown): string =>
  JSON.stringify(value, (_key, v) => (isObject(v) && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== null && x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1))) : v)) ?? '';

export const same = (a: unknown, b: unknown) => stable(a) === stable(b);

/** Puts what differs between `before` and `after` into `target`, and leaves everything else in it as it is. */
export function merge(target: Row, before: Row, after: Row): void {
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const a = before[key], b = after[key];
    if (same(a, b)) continue;
    // Entries of a list have no names. They can only be matched while none is added or removed.
    const alike = isObject(a) && isObject(b) && isObject(target[key]) && Array.isArray(a) === Array.isArray(b) && (!Array.isArray(a) || (a.length === (b as unknown[]).length && [...a, ...(b as unknown[])].every(isObject)));
    if (b === undefined) delete target[key];
    else if (alike) merge(target[key], a, b);
    else target[key] = structuredClone(b);
  }
}

/** The next document: Cloudflare's own, with the change made to it. */
export function applyChange(raw: Config, seen: Doc, change: (config: Config) => void): Config {
  const after = structuredClone(seen.config), next = structuredClone(raw);
  for (const part of ['tools', 'triggers', 'variables', 'settings'] as const) after[part] ??= {};
  change(after);
  merge(next, seen.config, after);
  return next;
}

/** Four letters, as Cloudflare names things in this document. */
export function newId(config: Config): string {
  const all = JSON.stringify(config);
  for (;;) {
    const id = Array.from(crypto.getRandomValues(new Uint8Array(4)), (n) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'[n % 52]).join('');
    if (!all.includes(`"${id}"`)) return id;
  }
}

/* ---------- Tools ---------- */

export interface Setting {
  key: string;
  label: string;
  type?: 'text' | 'switch' | 'secret';
  hint?: string;
  placeholder?: string;
  optional?: boolean;
  /** What is wrong with a value. */
  check?: (value: string) => string | undefined;
}

export interface Kind {
  /** Its name in the document. */
  component: string;
  name: string;
  about: string;
  /** Who gets the data. */
  to?: string;
  settings: Setting[];
  permissions: string[];
  /** The part of an action that says what is sent. */
  content: { key: string; label: string; hint?: string; code?: boolean };
  /** What a new tool does on every page view. */
  first: Omit<Action, 'firingTriggers' | 'blockingTriggers'>;
}

/** Where an action keeps the name that people see. */
export const ACTION_NAME = '__zaraz_setting_name';

/** A Google ID of another product, which people often have at hand instead. */
function measurementId(value: string): string | undefined {
  if (/^AW-/i.test(value)) return 'An ID with AW- belongs to Google Ads. Add Google Ads in the Cloudflare dashboard.';
  if (/^GTM-/i.test(value)) return 'An ID with GTM- belongs to Google Tag Manager. Zaraz replaces it: add its tools one by one.';
  if (/^UA-/i.test(value)) return 'An ID with UA- belongs to the old Google Analytics, which no longer works. Use the ID with G-.';
  return /^G-[A-Z0-9]+$/i.test(value) || isTemplate(value) ? undefined : 'The measurement ID starts with G- and has only letters and numbers.';
}

/** The tools that can be added here. Their names in the document are published by Cloudflare, those of most others are not. */
export const KINDS: Kind[] = [
  {
    component: 'google-analytics_v4', name: 'Google Analytics 4', to: 'Google',
    about: 'Counts visits and shows what people do on your site. Also for a Google tag whose ID starts with G-.',
    settings: [
      { key: 'tid', label: 'Measurement ID', placeholder: 'G-XXXXXXXXXX', hint: 'In Google Analytics under Admin, Data streams.', check: measurementId },
      { key: 'hideOriginalIP', label: 'Hide the IP address', type: 'switch', hint: 'Google does not get the IP address of your visitors. Its reports then lack data such as where they are.' },
      { key: 'ecommerce', label: 'Send shop events', type: 'switch', hint: 'Passes on carts and orders that your site reports with zaraz.ecommerce().' },
    ],
    permissions: ['access_client_kv', 'server_network_requests'],
    content: { key: 'en', label: 'Event name', hint: 'The name that Google Analytics shows, for example sign_up.' },
    first: { actionType: 'pageview', data: { [ACTION_NAME]: 'Page view' } },
  },
  {
    component: 'facebook-pixel', name: 'Facebook Pixel', to: 'Meta',
    about: 'Tells Meta what people do on your site, to measure ads on Facebook and Instagram.',
    settings: [
      { key: 'property', label: 'Pixel ID', placeholder: '123456789012345', hint: 'In the Events Manager of Meta, below the name of your site.', check: (v) => (/^\d+$/.test(v) || isTemplate(v) ? undefined : 'The pixel ID has only digits.') },
      { key: 'accessToken', label: 'Conversions API access token', type: 'secret', hint: 'Made in the Events Manager. Meta accepts events from a server only with it.' },
      { key: 'ecommerce', label: 'Send shop events', type: 'switch', hint: 'Passes on carts and orders that your site reports with zaraz.ecommerce().' },
    ],
    permissions: ['access_client_kv', 'server_network_requests'],
    content: { key: 'ev', label: 'Event name', hint: 'One of Meta’s standard events, for example Lead, or your own name.' },
    first: { actionType: 'pageview', data: { [ACTION_NAME]: 'Page view', ev: 'PageView' } },
  },
  {
    component: 'html', name: 'Custom HTML',
    about: 'Puts HTML or a script into your pages. For services that Zaraz does not know.',
    settings: [],
    permissions: ['execute_unsafe_scripts'],
    content: { key: 'htmlCode', label: 'HTML code', code: true },
    first: { actionType: 'event', data: { [ACTION_NAME]: 'Every page view' } },
  },
];

export const kindOf = (tool: Tool) => KINDS.find((k) => k.component === tool.component);

/** A tool's product, in words. */
export function productOf(tool: Tool): string {
  if (tool.type === 'custom-mc') return 'Your own component';
  const name = kindOf(tool)?.name ?? (tool.component ?? '').replace(/[-_]+/g, ' ').trim();
  return name ? name.charAt(0).toUpperCase() + name.slice(1) : 'Unknown';
}

/** A picture that is loaded when a page opens, as HTML: many services count visits this way. */
export function pictureCode(address: string): string {
  const safe = address.trim().replace(/&(?!(?:\w+|#\d+);)/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  return `<img src="${safe}" width="1" height="1" alt="" style="display:none">`;
}

const PAGEVIEW = 'Pageview';

/** The trigger that fires on every page view. */
export const pageviewOf = (config: Config): string | undefined => (config.triggers?.[PAGEVIEW] ? PAGEVIEW : Object.keys(config.triggers ?? {}).find((id) => config.triggers[id].system === 'pageload'));

export function newTool(kind: Kind, name: string, settings: Row, trigger: string, actionId: string, content?: string): Tool {
  const data = { ...kind.first.data, ...(content !== undefined && { [kind.content.key]: content }) };
  return {
    name, enabled: true, type: 'component', component: kind.component, settings, defaultFields: {}, permissions: [...kind.permissions], blockingTriggers: [],
    actions: { [actionId]: { actionType: kind.first.actionType, blockingTriggers: [], firingTriggers: [trigger], data } },
  };
}

/** Tools from before 2024 keep their actions in a list without names, where none can be added or removed safely. */
export const isOld = (tool: Tool) => !Object.keys(tool.actions ?? {}).length && !!tool.neoEvents?.length;
export const actionsOf = (tool: Tool): [string, Action][] => Object.entries((isOld(tool) ? tool.neoEvents : tool.actions) ?? {});
export const actionName = (action: Action) => String(action.data?.[ACTION_NAME] ?? '') || ({ pageview: 'Page view', ecommerce: 'Shop events' } as Words)[action.actionType] || 'Event';
export const nameAction = (action: Action, name: string) => { action.data = { ...action.data, [ACTION_NAME]: name }; };

export function toolProblem(tool: Tool, before: Tool | undefined, consent?: Consent): string | undefined {
  if (!tool.name.trim()) return 'Enter a name.';
  for (const s of kindOf(tool)?.settings ?? []) {
    const value = String(tool.settings[s.key] ?? '').trim();
    if (s.type === 'switch' || s.type === 'secret' || (before && String(before.settings[s.key] ?? '') === value)) continue;
    if (!value) return `${s.label} is required.`;
    const problem = s.check?.(value);
    if (problem) return problem;
  }
  const content = kindOf(tool)?.content;
  for (const [key, action] of actionsOf(tool)) {
    const name = actionName(action), old = before && Object.fromEntries(actionsOf(before))[key];
    if (!action.firingTriggers?.length) return `Choose at least one trigger for “${name}”.`;
    const both = action.firingTriggers.find((id) => action.blockingTriggers?.includes(id));
    if (both && !(old && same(old, action))) return `“${name}” has the same trigger for running and for not running.`;
    if (content && action.actionType === 'event' && !String(action.data[content.key] ?? '').trim() && !(old && same(old.data, action.data))) return `${content.label} is required for “${name}”.`;
  }
  const missing = vendorProblem(tool, consent);
  if (missing) return missing;
  if (tool.vendorPolicyUrl && tool.vendorPolicyUrl !== before?.vendorPolicyUrl && !/^https?:\/\/[^\s/]+\.[^\s]+$/.test(tool.vendorPolicyUrl)) return 'The address of the privacy policy starts with https://.';
}

/** Cloudflare does not know who is behind these. */
export const needsVendor = (tool: Tool) => tool.type === 'custom-mc' || tool.component === 'html';

/** What a consent window that follows the IAB rules would lack. */
export const vendorProblem = (tool: Tool, consent?: Consent) => (tool.defaultPurpose && consent?.tcfCompliant && needsVendor(tool) && !(tool.vendorName?.trim() && tool.vendorPolicyUrl?.trim()) ? 'Enter the name of the vendor and the address of its privacy policy. The consent window has to show both.' : undefined);

/* ---------- Triggers ---------- */

export const RULES: [action: string, label: string, about: string][] = [
  ['pageview', 'A page opens', 'Every time somebody opens a page.'],
  ['event', 'Your code reports an event', 'When a script of your site calls zaraz.track() with this name.'],
  ['clickListener', 'A click', 'When somebody clicks something on the page.'],
  ['formSubmission', 'A form is sent', 'When somebody sends a form.'],
  ['scrollDepth', 'Scrolling', 'When somebody has scrolled this far.'],
  ['timer', 'Time passes', 'After a time on the page.'],
  ['elementVisibility', 'Something comes into view', 'When a part of the page becomes visible.'],
  ['match', 'A value fits', 'A condition, for example that the page path starts with /shop.'],
];

/** Values that a rule can look at. The last part of a name in `named` is chosen by the person. */
export const LOOKS: { id: string; label: string; path: string; named?: string }[] = [
  { id: 'path', label: 'Page path', path: 'system.page.url.pathname' },
  { id: 'url', label: 'Full address', path: 'system.page.url.href' },
  { id: 'host', label: 'Domain name', path: 'system.page.url.hostname' },
  { id: 'title', label: 'Page title', path: 'system.page.title' },
  { id: 'referrer', label: 'Address that the visitor came from', path: 'system.page.referrer' },
  { id: 'query', label: 'Parameter in the address', path: 'system.page.query.', named: 'Name of the parameter' },
  { id: 'cookie', label: 'Cookie', path: 'system.cookies.', named: 'Name of the cookie' },
  { id: 'event', label: 'Event name', path: 'client.__zarazTrack' },
  { id: 'property', label: 'Property of an event', path: 'client.', named: 'Name of the property' },
  { id: 'country', label: 'Country code', path: 'system.device.location.country' },
  { id: 'eu', label: 'In the European Union (1 or 0)', path: 'system.device.location.isEUCountry' },
  { id: 'language', label: 'Browser language', path: 'system.device.language' },
];

export const OPS: [string, string][] = [
  ['EQUALS', 'is'], ['CONTAINS', 'contains'], ['STARTS_WITH', 'starts with'], ['ENDS_WITH', 'ends with'], ['MATCH_REGEX', 'matches the regular expression'], ['NOT_MATCH_REGEX', 'does not match the regular expression'],
  ['GREATER_THAN', 'is more than'], ['GREATER_THAN_OR_EQUAL', 'is at least'], ['LESS_THAN', 'is less than'], ['LESS_THAN_OR_EQUAL', 'is at most'],
];

/** What a rule looks at: one of LOOKS, or an expression of its own. */
export function lookOf(match = ''): { id: string; name: string } {
  const path = match.match(/^\s*\{\{\s*([\w.]+)\s*\}\}\s*$/)?.[1];
  const look = path && (LOOKS.find((l) => !l.named && l.path === path) ?? LOOKS.find((l) => l.named && path.startsWith(l.path) && /^\w+$/.test(path.slice(l.path.length))));
  return look ? { id: look.id, name: look.named ? path.slice(look.path.length) : '' } : { id: 'own', name: match };
}

export function matchOf(id: string, name = ''): string {
  const look = LOOKS.find((l) => l.id === id);
  return look ? `{{ ${look.path}${look.named ? name.trim() : ''} }}` : name;
}

export function ruleKind(rule: Rule): string {
  if (rule.action) return rule.action;
  if (lookOf(rule.match).id !== 'event' || rule.op !== 'EQUALS') return 'match';
  return rule.value === PAGEVIEW ? 'pageview' : 'event';
}

export function newRule(kind: string, id?: string): Rule {
  const at = id === undefined ? {} : { id };
  switch (kind) {
    case 'pageview': return { ...at, match: matchOf('event'), op: 'EQUALS', value: PAGEVIEW };
    case 'event': return { ...at, match: matchOf('event'), op: 'EQUALS', value: '' };
    case 'clickListener': return { ...at, action: kind, settings: { type: 'css', selector: '', waitForTags: 500 } };
    case 'formSubmission': return { ...at, action: kind, settings: { selector: '', validate: true } };
    case 'scrollDepth': return { ...at, action: kind, settings: { positions: '50%' } };
    case 'timer': return { ...at, action: kind, settings: { interval: 5000, limit: 1 } };
    case 'elementVisibility': return { ...at, action: kind, settings: { selector: '' } };
    default: return { ...at, match: matchOf('path'), op: 'STARTS_WITH', value: '' };
  }
}

const seconds = (ms: number) => (ms % 1000 ? `${ms} ms` : `${ms / 1000} ${ms === 1000 ? 'second' : 'seconds'}`);

export function ruleWords(rule: Rule): string {
  const { settings: s = {} } = rule;
  switch (ruleKind(rule)) {
    case 'pageview': return 'a page opens';
    case 'event': return `your code reports “${rule.value}”`;
    case 'clickListener': return `a click on ${s.selector}`;
    case 'formSubmission': return `the form ${s.selector} is sent${s.validate ? ' without mistakes' : ''}`;
    case 'scrollDepth': return `scrolled ${s.positions}`;
    case 'timer': return s.limit === 1 ? `after ${seconds(s.interval)}` : `every ${seconds(s.interval)}${s.limit ? `, up to ${s.limit} times` : ''}`;
    case 'elementVisibility': return `${s.selector} comes into view`;
    case 'match': {
      const { id, name } = lookOf(rule.match), look = LOOKS.find((l) => l.id === id);
      const what = !look ? name : look.named ? `${look.label.toLowerCase()} ${name}` : look.label.toLowerCase();
      return `${what} ${OPS.find(([op]) => op === rule.op)?.[1] ?? rule.op} ${rule.value === '' ? 'empty' : rule.value}`;
    }
    default: return 'a rule that only the dashboard shows';
  }
}

export function triggerWords(trigger: Trigger): string {
  if (trigger.system === 'pageload') return 'A page opens';
  const words = [(trigger.loadRules ?? []).map(ruleWords).join(', and '), (trigger.excludeRules ?? []).map(ruleWords).join(', or ')];
  const text = `${words[0]}${words[1] && `, except ${words[1]}`}`;
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : 'No rule yet';
}

/** `valid` tells whether the browser understands a CSS selector. */
export function ruleProblem(rule: Rule, valid: (selector: string) => boolean = () => true): string | undefined {
  const { settings: s = {} } = rule, kind = ruleKind(rule);
  const selector = String(s.selector ?? '').trim();
  const whole = (value: unknown, least: number) => Number.isInteger(value) && (value as number) >= least;
  if (['clickListener', 'formSubmission', 'elementVisibility'].includes(kind)) {
    if (!selector) return 'Say which part of the page the rule is about.';
    if (s.type !== 'xpath' && !valid(selector)) return `“${selector}” is not a CSS selector. An ID starts with #, a class starts with a dot.`;
  }
  switch (kind) {
    case 'event': return rule.value?.trim() ? undefined : 'Enter the name of the event.';
    case 'clickListener': return whole(s.waitForTags, 0) ? undefined : 'The waiting time is a whole number of milliseconds, 0 or more.';
    case 'scrollDepth': return /^\d+(\.\d+)?(px|%)$/.test(String(s.positions).trim()) ? undefined : 'Write the distance as a percentage such as 50%, or in pixels such as 300px.';
    case 'timer': return !whole(s.interval, 50) ? 'The time is a whole number of milliseconds, at least 50.' : !whole(s.limit, 0) ? 'The number of times is a whole number, 0 or more.' : undefined;
    case 'match': {
      const { id, name } = lookOf(rule.match);
      if (id === 'own' && !name.trim()) return 'Choose what the rule looks at.';
      if (id === 'own' && /^\s*\{\{\s*(system\.page\.query|system\.cookies|client)\.[^}]*\}\}\s*$/.test(name) && !/[$()[\]`]/.test(name)) return 'Enter a name with only letters, numbers and underscores. For other names, make the trigger in the dashboard.';
      if (!rule.value?.trim()) return 'Enter the value to compare with.';
      if (/REGEX/.test(rule.op ?? '')) try { new RegExp(rule.value); } catch { return `“${rule.value}” is not a regular expression.`; }
      if (/THAN/.test(rule.op ?? '') && !Number.isFinite(Number(rule.value)) && !isTemplate(rule.value)) return `“${rule.value}” is not a number.`;
    }
  }
}

export function triggerProblem(trigger: Trigger, before?: Trigger, valid?: (selector: string) => boolean): string | undefined {
  if (!trigger.name.trim()) return 'Enter a name.';
  if (!trigger.loadRules.length) return 'Add at least one rule.';
  const old = new Set((before?.loadRules ?? []).map(stable));
  return trigger.loadRules.filter((r) => !old.has(stable(r))).map((r) => ruleProblem(r, valid)).find(Boolean);
}

/** Conditions alone are also true for every other event on the page. */
export const firesTooOften = (rules: Rule[]) => rules.length > 0 && rules.every((r) => ruleKind(r) === 'match' && !['event', 'property', 'own'].includes(lookOf(r.match).id));

/** Tools that run, or do not run, because of this trigger. */
export const triggerUsers = (config: Config, id: string): string[] =>
  Object.values(config.tools ?? {}).filter((t) => [t.blockingTriggers, ...[...Object.values(t.actions ?? {}), ...(t.neoEvents ?? [])].flatMap((a) => [a.firingTriggers, a.blockingTriggers])].some((list) => list?.includes(id))).map((t) => t.name);

/** Trigger names of a tool, without repeating any. */
export const triggersOf = (config: Config, tool: Tool): string[] => [...new Set(actionsOf(tool).flatMap(([, a]) => a.firingTriggers ?? []))].map((id) => config.triggers?.[id]?.name ?? id);

/* ---------- Variables ---------- */

/** What Cloudflare or an event provides, such as system.page.title. The names in it are not those of variables. */
const PROVIDED = /(?<![\w$.-])(?:system|client)(?:\.(?:(?:(?!-variables\.)[\w$-])+|`[^`]*`))+/g;

/** Tools and triggers with an expression that seems to name this variable. How Cloudflare writes one is not documented. */
export function variableUsers(config: Config, id: string): string[] {
  const name = config.variables[id]?.name;
  const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const named = new RegExp(`(?<![\\w-])(?:${[id, name].filter(Boolean).map((t) => escape(t!)).join('|')})(?![\\w-])`);
  const uses = (value: unknown): boolean => (typeof value === 'string' ? [...value.matchAll(/\{\{([^]*?)\}\}/g)].some((m) => named.test(m[1].replace(PROVIDED, ''))) : isObject(value) && Object.values(value).some(uses));
  return [...Object.values(config.tools ?? {}).filter(uses).map((t) => t.name), ...Object.values(config.triggers ?? {}).filter(uses).map((t) => `the trigger ${t.name}`)];
}

export function variableProblem(config: Config, id: string | undefined, { name, type, value }: Variable): string | undefined {
  if (!name.trim()) return 'Enter a name.';
  if (Object.entries(config.variables ?? {}).some(([other, v]) => other !== id && v.name.toLowerCase() === name.trim().toLowerCase())) return 'Another variable already has this name.';
  if (type === 'worker') return value ? undefined : 'Choose a Worker.';
  // The current value of a private variable is not known here.
  if (!value && !(type === 'secret' && id)) return 'Enter a value.';
}

/* ---------- Consent ---------- */

export const languageOf = (consent?: Consent): string => consent?.defaultLanguage || Object.keys(consent?.consentModalIntroHTMLWithTranslations ?? {})[0] || Object.keys(Object.values(consent?.purposesWithTranslations ?? {})[0]?.name ?? {})[0] || 'en';

/** Every language that texts are written in. */
export function languagesOf(consent?: Consent): string[] {
  const texts = [consent?.consentModalIntroHTMLWithTranslations, ...Object.values(consent?.buttonTextTranslations ?? {}), ...Object.values(consent?.purposesWithTranslations ?? {}).flatMap((p) => [p.name, p.description])];
  return [...new Set([languageOf(consent), ...texts.flatMap((t) => Object.keys(t ?? {}))])];
}

export interface Purpose {
  id: string;
  name: string;
  description: string;
}

/** Purposes in one language, in their order. Older setups have only one language. */
export function purposesOf(consent?: Consent, language = languageOf(consent)): Purpose[] {
  const many = Object.entries(consent?.purposesWithTranslations ?? {});
  if (!many.length) return Object.entries(consent?.purposes ?? {}).map(([id, p]) => ({ id, name: p.name, description: p.description }));
  const read = (words?: Words) => words?.[language] ?? Object.values(words ?? {})[0] ?? '';
  return many.sort(([, a], [, b]) => a.order - b.order).map(([id, p]) => ({ id, name: read(p.name), description: read(p.description) }));
}

export function setPurpose(consent: Consent, { id, name, description }: Purpose): void {
  const language = languageOf(consent);
  const old = consent.purposes?.[id];
  if (old) Object.assign(old, { name, description });
  const many = consent.purposesWithTranslations;
  if (many?.[id]) {
    many[id].name = { ...many[id].name, [language]: name };
    many[id].description = { ...many[id].description, [language]: description };
  } else if (!old && consent.purposes && !Object.keys(many ?? {}).length && Object.keys(consent.purposes).length) {
    consent.purposes[id] = { name, description };
  } else if (!old) {
    consent.purposesWithTranslations = { ...many, [id]: { name: { [language]: name }, description: { [language]: description }, order: Math.max(-1, ...Object.values(many ?? {}).map((p) => p.order)) + 1 } };
  }
}

export function dropPurpose(consent: Consent, id: string): void {
  delete consent.purposes?.[id];
  delete consent.purposesWithTranslations?.[id];
}

export const purposeUsers = (config: Config, id: string): string[] => [...Object.values(config.tools ?? {}).filter((t) => t.defaultPurpose === id).map((t) => t.name), ...((config.analytics as Row | undefined)?.defaultPurpose === id ? ['Monitoring'] : [])];

const BUTTONS = ['accept_all', 'reject_all', 'confirm_my_choices'] as const;
export type ConsentTexts = Record<'intro' | (typeof BUTTONS)[number] | 'companyName' | 'companyEmail' | 'companyStreetAddress', string>;

export function textsOf(consent?: Consent): ConsentTexts {
  const language = languageOf(consent);
  return {
    intro: consent?.consentModalIntroHTMLWithTranslations?.[language] ?? consent?.consentModalIntroHTML ?? '',
    ...(Object.fromEntries(BUTTONS.map((b) => [b, consent?.buttonTextTranslations?.[b]?.[language] ?? ''])) as Pick<ConsentTexts, (typeof BUTTONS)[number]>),
    companyName: consent?.companyName ?? '', companyEmail: consent?.companyEmail ?? '', companyStreetAddress: consent?.companyStreetAddress ?? '',
  };
}

/** Changes only the texts that differ, in the main language. */
export function setTexts(consent: Consent, texts: ConsentTexts): void {
  const language = languageOf(consent), before = textsOf(consent);
  if (texts.intro !== before.intro) {
    if (consent.consentModalIntroHTML !== undefined) consent.consentModalIntroHTML = texts.intro;
    if (consent.consentModalIntroHTMLWithTranslations || consent.consentModalIntroHTML === undefined) consent.consentModalIntroHTMLWithTranslations = { ...consent.consentModalIntroHTMLWithTranslations, [language]: texts.intro };
  }
  if (BUTTONS.some((b) => texts[b] !== before[b])) {
    const all = structuredClone(consent.buttonTextTranslations) ?? { accept_all: {}, reject_all: {}, confirm_my_choices: {} };
    for (const b of BUTTONS) {
      all[b] ??= {};
      if (texts[b].trim()) all[b][language] = texts[b].trim();
      else delete all[b][language];
    }
    consent.buttonTextTranslations = all;
  }
  for (const key of ['companyName', 'companyEmail', 'companyStreetAddress'] as const) if (texts[key] !== before[key]) consent[key] = texts[key].trim();
}

/* ---------- Settings ---------- */

export interface SettingSwitch {
  /** Where it is: at the top, or in `settings`. */
  at: 'top' | 'settings';
  key: string;
  label: string;
  about: string;
  /** What to say before it is turned off, or on, while changes go live at once. */
  off: string;
  on?: string;
}

export const GENERAL: SettingSwitch[] = [
  { at: 'settings', key: 'autoInjectScript', label: 'Add Zaraz to your pages', about: 'Cloudflare puts the script into every page by itself.', off: 'No tool runs any more, unless you put the Zaraz script into your pages by hand.', on: 'All tools that are on start to run for your visitors.' },
  { at: 'top', key: 'historyChange', label: 'Single page apps', about: 'Counts a page view whenever the address changes, also if no new page loads.', off: 'On a site that changes its pages without loading them, only the first page of a visit is counted.' },
  { at: 'top', key: 'dataLayer', label: 'Data layer', about: 'Understands dataLayer.push(), which many sites have from Google Tag Manager.', off: 'Events that your site reports with dataLayer.push() no longer reach any tool.' },
  { at: 'settings', key: 'ecommerce', label: 'Shop events', about: 'Lets your site report carts and orders with zaraz.ecommerce().', off: 'Carts and orders that your site reports no longer reach any tool.' },
];

export const PRIVACY: SettingSwitch[] = [
  { at: 'settings', key: 'hideIPAddress', label: 'Shorten IP addresses', about: 'Tools get only a part of the visitor’s IP address.', off: 'Your tools get the full IP address of every visitor.' },
  { at: 'settings', key: 'hideQueryParams', label: 'Shorten page addresses', about: 'Removes everything after the question mark. Tools then do not see campaign codes such as utm_source either.', off: 'Your tools get the full address of every page, with everything after the question mark.' },
  { at: 'settings', key: 'hideUserAgent', label: 'Simplify browser details', about: 'Removes details such as the version of the operating system.', off: 'Your tools get all browser details of every visitor.' },
  { at: 'settings', key: 'hideExternalReferer', label: 'Hide where visitors come from', about: 'Tools do not see the address of another site that led to yours.', off: 'Your tools see from which address of another site a visitor came.' },
];

const holder = (config: Config, { at }: SettingSwitch): Row => (at === 'top' ? config : config.settings);
export const isOn = (config: Config, def: SettingSwitch) => holder(config, def)?.[def.key] === true;
export const turn = (config: Config, def: SettingSwitch, on: boolean) => { holder(config, def)[def.key] = on; };

/* ---------- What is different ---------- */

export interface Change {
  area: 'Tool' | 'Trigger' | 'Variable' | 'Consent' | 'Settings';
  name: string;
  what: 'added' | 'removed' | 'changed';
  details: string[];
}

/** Without what Cloudflare sets by itself, and without empty lists and objects, which mean the same as nothing. */
function plain(value: unknown): unknown {
  if (Array.isArray(value)) return value.length ? value.map(plain) : undefined;
  if (!isObject(value)) return value ?? undefined;
  const entries = Object.entries(value).filter(([key]) => key !== 'mutableId').map(([key, v]) => [key, plain(v)] as const).filter(([, v]) => v !== undefined);
  return entries.length ? Object.fromEntries(entries) : undefined;
}
const differs = (a: unknown, b: unknown) => !same(plain(a), plain(b));

const show = (value: unknown): string => (value === true ? 'on' : value === false ? 'off' : value === undefined || value === null || value === '' ? 'nothing' : isObject(value) ? '' : String(value));
/** One changed value. Long ones, such as code, are only named. */
function step(label: string, a: unknown, b: unknown): string {
  const from = show(a), to = show(b);
  return from && to && from.length <= 60 && to.length <= 60 ? `${label}: ${from} → ${to}` : `${label} changed`;
}
const keysOf = (a?: unknown, b?: unknown) => [...new Set([...Object.keys(isObject(a) ? a : {}), ...Object.keys(isObject(b) ? b : {})])];

/** What has to happen to `from` to become `to`, in words. */
export function changes(from: Doc, to: Doc): Change[] {
  const a = from.config, b = to.config, out: Change[] = [];
  const secretsOf = (id: string) => [...new Set([...Object.keys(from.hidden), ...Object.keys(to.hidden)])].filter((path) => path.startsWith(`tools/${id}/`) && from.hidden[path] !== to.hidden[path]);
  const triggerName = (id: string) => b.triggers?.[id]?.name ?? a.triggers?.[id]?.name ?? id;
  const purposeName = (id?: string) => (id ? [...purposesOf(b.consent), ...purposesOf(a.consent)].find((p) => p.id === id)?.name ?? id : undefined);

  const each = <T extends { name: string }>(area: Change['area'], one: Record<string, T> = {}, two: Record<string, T> = {}, details: (id: string, x: T, y: T) => string[], also: (id: string) => boolean = () => false) => {
    for (const id of keysOf(one, two)) {
      const x = one[id], y = two[id];
      if (!x) out.push({ area, name: y.name, what: 'added', details: [] });
      else if (!y) out.push({ area, name: x.name, what: 'removed', details: [] });
      else if (differs(x, y) || also(id)) {
        const list = details(id, x, y);
        out.push({ area, name: y.name, what: 'changed', details: [...(x.name !== y.name ? [`Name: ${x.name} → ${y.name}`] : []), ...(list.length || x.name !== y.name ? list : ['Other details changed'])] });
      }
    }
  };

  each('Tool', a.tools, b.tools, (id, x, y) => {
    const list: string[] = [];
    if (x.enabled !== y.enabled) list.push(y.enabled ? 'Turned on' : 'Turned off');
    const labels = Object.fromEntries((kindOf(y)?.settings ?? []).map((s) => [s.key, s.label]));
    for (const key of keysOf(x.settings, y.settings)) if (differs(x.settings?.[key], y.settings?.[key])) list.push(step(labels[key] ?? key, x.settings?.[key], y.settings?.[key]));
    for (const key of keysOf(x.defaultFields, y.defaultFields)) if (differs(x.defaultFields?.[key], y.defaultFields?.[key])) list.push(step(`Default field ${key}`, x.defaultFields?.[key], y.defaultFields?.[key]));
    if (x.defaultPurpose !== y.defaultPurpose) list.push(step('Purpose', purposeName(x.defaultPurpose), purposeName(y.defaultPurpose)));
    const before = Object.fromEntries(actionsOf(x)), after = Object.fromEntries(actionsOf(y));
    for (const key of keysOf(before, after)) {
      const p = before[key], q = after[key];
      if (!p) list.push(`Action ${actionName(q)} added`);
      else if (!q) list.push(`Action ${actionName(p)} removed`);
      else if (differs(p, q)) {
        const names = (ids?: string[]) => (ids ?? []).map(triggerName).join(', ');
        const runs = differs(p.firingTriggers, q.firingTriggers) && step(`Action ${actionName(q)} runs on`, names(p.firingTriggers), names(q.firingTriggers));
        list.push(runs || `Action ${actionName(q)} changed`);
      }
    }
    for (const path of secretsOf(id)) {
      const key = path.split('/').at(-1)!;
      list.push(`${labels[key] ?? key} changed`);
    }
    return list;
  }, (id) => secretsOf(id).length > 0);

  each('Trigger', a.triggers, b.triggers, (_id, x, y) => (triggerWords(x) === triggerWords(y) ? [] : [`${triggerWords(x)} → ${triggerWords(y)}`]));
  each('Variable', a.variables, b.variables, (_id, x, y) => {
    const value = (v: Variable) => (isObject(v.value) ? `Worker ${(v.value as WorkerRef).escapedWorkerName}` : v.type === 'secret' ? 'private' : v.value);
    return differs(value(x), value(y)) ? [step('Value', value(x), value(y))] : [];
  });

  const consent = (key: string) => [a.consent?.[key], b.consent?.[key]];
  const texts: string[] = [];
  for (const key of keysOf(a.consent, b.consent)) {
    const [x, y] = consent(key);
    if (!differs(x, y)) continue;
    if (key === 'enabled') texts.push(y ? 'Turned on' : 'Turned off');
    else if (key === 'purposes' || key === 'purposesWithTranslations') texts.push('Purposes changed');
    else texts.push(/HTML|Text/.test(key) ? 'Texts of the window changed' : step(key, x, y));
  }
  if (texts.length) out.push({ area: 'Consent', name: 'Cookie consent', what: 'changed', details: [...new Set(texts)] });

  const known = [...GENERAL, ...PRIVACY], settings: string[] = [];
  for (const key of keysOf(a.settings, b.settings)) if (differs(a.settings?.[key], b.settings?.[key])) settings.push(step(known.find((s) => s.at === 'settings' && s.key === key)?.label ?? key, a.settings?.[key], b.settings?.[key]));
  // The version only counts how often something was saved.
  for (const key of keysOf(a, b)) if (!['tools', 'triggers', 'variables', 'settings', 'consent', 'zarazVersion'].includes(key) && differs(a[key], b[key])) settings.push(key === 'debugKey' ? 'Debug key changed' : step(known.find((s) => s.at === 'top' && s.key === key)?.label ?? key, a[key], b[key]));
  if (settings.length) out.push({ area: 'Settings', name: 'Settings', what: 'changed', details: settings });
  return out;
}

/** "A, B and C" */
export function listed(names: string[], most = 4): string {
  const shown = names.length > most ? [...names.slice(0, most - 1), `${names.length - most + 1} more`] : names;
  return shown.length < 2 ? shown.join('') : `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`;
}

/** "3 changes" */
export const countOf = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;
