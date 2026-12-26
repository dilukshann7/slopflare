import type { Field, Form, Row } from '../lib/resource.ts';
import { ruleLines, rulesFrom } from '../lib/managed-rules.ts';
import { cacheResponseRules, cacheRules } from './cache-phases.ts';

/**
 * One kind of rule. Field paths point into the rule. Paths without a dot, other than `action`,
 * are choices of the form only: `read` fills them in and `write` turns them into the rule.
 */
export interface Phase {
  id: string;
  phase: string;
  title: string;
  about: string;
  where: 'security' | 'rules';
  /** Action of every rule in this phase, when there is only one. */
  action?: string;
  fields: Field[];
  /** Permission that the token needs, as Cloudflare names it. */
  needs: string;
  add?: string;
  hint?: string;
  /** Label of the button that repeats the fields, for actions that hold a list. A function decides by the first set of fields. */
  many?: string | ((first: Form) => string | undefined);
  /** With `many` as a function: fields that stand once above the repeated ones. */
  head?: string[];
  /** Fields for a special case, which the form shows only on request. */
  groups?: { title: string; about?: string; paths: string[] }[];
  /** What the form shows for a rule: one entry per set of fields. */
  read?: (rule: Row) => Row[];
  /** Last change to the rule: form-only choices, and properties that depend on others. */
  write?: (rule: Row, forms: Form[], old?: Row) => void;
  /** A problem that a single field cannot see. */
  check?: (forms: Form[]) => string | null;
  /** False when the form would lose or hide what the rule really does. */
  fits?: (rule: Row) => boolean;
  /** What the rule does, in a few words. */
  tell: (rule: Row) => string;
}

const UNITS: [number, string][] = [[86_400, 'day'], [3600, 'hour'], [60, 'minute'], [1, 'second']];
export function span(seconds: number): string {
  const [size, unit] = UNITS.find(([s]) => seconds >= s && seconds % s === 0) ?? [1, 'second'];
  const n = seconds / size;
  return `${n.toLocaleString('en-US')} ${unit}${n === 1 ? '' : 's'}`;
}
const spans = (...list: number[]): [string, string][] => list.map((s) => [String(s), span(s)]);

export const ACTIONS: Record<string, string> = {
  block: 'Block', managed_challenge: 'Managed challenge', js_challenge: 'JavaScript challenge', challenge: 'Interactive challenge', skip: 'Skip', log: 'Log', execute: 'Run ruleset',
  redirect: 'Redirect', rewrite: 'Rewrite', route: 'Change origin', set_cache_settings: 'Cache settings', set_cache_control: 'Cache-Control', set_cache_tags: 'Cache tags', set_config: 'Settings', compress_response: 'Compression', serve_error: 'Error page',
};
export const actionName = (rule: Row) => ACTIONS[rule.action] ?? String(rule.action ?? '').replace(/_/g, ' ');

const number = Number as never;
const text = String as never;
const isTrue = ((v: string) => v === 'true') as never;
const params = (rule: Row): Row => (rule.action_parameters ??= {});
/** Deletes a property, and the object around it if nothing else is left. */
function drop(owner: Row, key: string, inner?: string): void {
  if (inner && owner[key]) {
    delete owner[key][inner];
    if (Object.keys(owner[key]).length) return;
  }
  delete owner[key];
}

/* ---------- Security ---------- */

const PRODUCTS: [string, string][] = [['zoneLockdown', 'Zone lockdown'], ['uaBlock', 'User agent rules'], ['bic', 'Browser integrity check'], ['hot', 'Hotlink protection'], ['securityLevel', 'Security level']];
const SKIP: [string, string][] = [['ruleset', 'The remaining custom rules'], ['http_ratelimit', 'Rate limits'], ['http_request_firewall_managed', 'Managed rules'], ['http_request_sbfm', 'Super Bot Fight Mode']];

const blocks = (f: Form) => f.action === 'block';
const answers = (f: Form) => blocks(f) && f.answer === 'own';
const ANSWER = (code: string): Field[] => [
  { path: 'answer', label: 'Blocked visitors see', type: 'select', options: [['default', "Cloudflare's block page"], ['own', 'My own answer (paid plans)']], value: 'default', when: blocks },
  { path: 'action_parameters.response.content_type', label: 'Type of answer', type: 'select', options: [['text/html', 'HTML'], ['text/plain', 'Text'], ['application/json', 'JSON'], ['text/xml', 'XML']], value: 'text/html', when: answers },
  { path: 'action_parameters.response.status_code', label: 'Status code', type: 'number', value: code, hint: 'From 400 to 499', when: answers },
  { path: 'action_parameters.response.content', label: 'Answer', type: 'area', when: answers },
];
const readAnswer = (rule: Row) => ({ ...rule, answer: rule.action_parameters?.response ? 'own' : 'default' });
const writeAnswer = (rule: Row, form: Form) => {
  if (form.answer !== 'own' && rule.action_parameters) drop(rule, 'action_parameters', 'response');
};

const COUNTERS: Record<string, string> = { 'ip.src': 'IP address', 'cf.unique_visitor_id': 'visitor' };

/** Rule types that Cloudflare runs, in the order in which they are shown. */
export const PHASES: Phase[] = [
  {
    id: 'waf', phase: 'http_request_firewall_custom', title: 'Custom rules', about: 'Block, challenge or allow requests that match a condition.', where: 'security', needs: 'Zone WAF',
    fields: [
      { path: 'action', label: 'Action', type: 'select', options: [['managed_challenge', 'Managed challenge'], ['block', 'Block'], ['js_challenge', 'JavaScript challenge'], ['challenge', 'Interactive challenge'], ['skip', 'Skip other protection'], ['log', 'Log only (Enterprise)']], value: 'managed_challenge' },
      { path: 'skip', label: 'Skip', type: 'checks', options: SKIP, value: ['ruleset'], optional: true, when: (f) => f.action === 'skip' },
      { path: 'action_parameters.products', label: 'Also skip', type: 'checks', options: PRODUCTS, optional: true, when: (f) => f.action === 'skip' },
      { path: 'logging.enabled', label: 'List skipped requests under Events', type: 'switch', value: true, when: (f) => f.action === 'skip' },
      ...ANSWER('403'),
    ],
    read: (rule) => [{ ...readAnswer(rule), logging: rule.logging ?? { enabled: true }, skip: [...(rule.action_parameters?.ruleset ? ['ruleset'] : []), ...(rule.action_parameters?.phases ?? [])] }],
    write: (rule, [form], old) => {
      if (rule.action === 'skip') {
        const chosen = form.skip as string[], phases = chosen.filter((x) => x !== 'ruleset'), to = params(rule);
        if (chosen.includes('ruleset')) to.ruleset = 'current';
        else delete to.ruleset;
        if (phases.length) to.phases = phases;
        else delete to.phases;
      } else {
        // Only skip rules take this setting.
        if (old?.action === 'skip') delete rule.logging;
        writeAnswer(rule, form);
      }
    },
    check: ([form]) => (form.action === 'skip' && !(form.skip as string[]).length && !(form['action_parameters.products'] as string[]).length ? 'Choose what to skip.' : null),
    fits: (rule) => !['phase', 'rules', 'rulesets'].some((k) => rule.action_parameters?.[k] !== undefined),
    tell: (rule) => {
      const { ruleset, phases = [], products = [] } = rule.action_parameters ?? {};
      const names = [...(ruleset ? ['ruleset'] : []), ...phases, ...products].map((id: string) => [...SKIP, ...PRODUCTS].find(([x]) => x === id)?.[1] ?? id);
      return names.length ? names.map((n, i) => (i && n !== 'Super Bot Fight Mode' ? n.charAt(0).toLowerCase() + n.slice(1) : n)).join(', ') : actionName(rule);
    },
  },
  {
    id: 'limits', phase: 'http_ratelimit', title: 'Rate limits', about: 'Stop visitors who send too many requests in a short time.', where: 'security', needs: 'Zone WAF', add: 'Add rate limit',
    hint: 'Free plan: one rule, on the URL path or known bots, counted over 10 seconds.',
    fields: [
      { path: 'ratelimit.requests_per_period', label: 'Requests allowed', type: 'number', value: '50' },
      { path: 'ratelimit.period', label: 'Within', type: 'select', options: spans(10, 15, 20, 30, 60, 120, 300, 600, 3600), value: '10', hint: 'Free: 10 seconds. Pro: up to 1 minute. Business: up to 10 minutes.', to: number },
      { path: 'ratelimit.characteristics', label: 'Counted for each', type: 'select', options: [['ip.src', 'IP address'], ['cf.unique_visitor_id', 'Visitor, even on a shared address (Business)']], value: 'ip.src', to: ((v: string) => ['cf.colo.id', v]) as never, back: ((v: string[]) => { const own = v.filter((c) => c !== 'cf.colo.id'); return own.length === 1 && own[0] in COUNTERS ? own[0] : null; }) as never },
      { path: 'action', label: 'Action', type: 'select', options: [['block', 'Block'], ['managed_challenge', 'Managed challenge'], ['js_challenge', 'JavaScript challenge'], ['challenge', 'Interactive challenge'], ['log', 'Log only (Enterprise)']], value: 'block' },
      { path: 'ratelimit.mitigation_timeout', label: 'Block for', type: 'select', options: [...spans(10, 30, 60, 300, 600, 3600, 86_400), ['0', 'Only while above the limit (Enterprise)']], value: '10', hint: 'Free: 10 seconds. Pro: up to 1 hour. Business: up to 1 day.', when: blocks, to: number },
      ...ANSWER('429'),
    ],
    // Without a duration the action lasts as long as the visitor is above the limit. A challenge that is turned into a block starts with the default instead.
    read: (rule) => [{ ...readAnswer(rule), ratelimit: { ...rule.ratelimit, mitigation_timeout: rule.ratelimit?.mitigation_timeout || (rule.action === 'block' ? 0 : undefined) } }],
    write: (rule, [form], old) => {
      // Free, Pro and Business refuse a duration for anything but a block.
      if (rule.action !== 'block' && rule.action !== old?.action) rule.ratelimit = { ...rule.ratelimit, mitigation_timeout: 0 };
      writeAnswer(rule, form);
    },
    fits: (rule) => rule.ratelimit?.requests_per_period !== undefined,
    tell: (rule) => {
      const { requests_per_period: n, period, mitigation_timeout: wait, characteristics = [] } = rule.ratelimit ?? {};
      const each = characteristics.filter((c: string) => c !== 'cf.colo.id').map((c: string) => COUNTERS[c] ?? c).join(' and ');
      return n === undefined ? actionName(rule) : `Above ${Number(n).toLocaleString('en-US')} requests in ${span(period)}${each ? ` per ${each}` : ''}${wait ? `, for ${span(wait)}` : ''}`;
    },
  },

  /* ---------- Rules ---------- */

  {
    id: 'redirects', phase: 'http_request_dynamic_redirect', title: 'Redirects', about: 'Send visitors to another address.', where: 'rules', action: 'redirect', needs: 'Dynamic URL Redirects', add: 'Add redirect',
    fields: [
      { path: 'target', label: 'New address', type: 'select', options: [['value', 'One fixed address'], ['expression', 'Built from the request']], value: 'value' },
      { path: 'action_parameters.from_value.status_code', label: 'Type', type: 'select', options: [['301', '301 permanent'], ['302', '302 temporary'], ['307', '307 temporary, keeps the method'], ['308', '308 permanent, keeps the method']], value: '301', optional: true, to: number },
      { path: 'action_parameters.from_value.target_url.value', label: 'Send to', placeholder: 'https://example.com/new', when: (f) => f.target === 'value' },
      { path: 'action_parameters.from_value.target_url.expression', label: 'Send to, as an expression', type: 'area', placeholder: 'concat("https://www.example.com", http.request.uri.path)', when: (f) => f.target === 'expression' },
      { path: 'action_parameters.from_value.preserve_query_string', label: 'Keep the query string', type: 'switch' },
    ],
    read: (rule) => [{ ...rule, target: rule.action_parameters?.from_value?.target_url?.expression !== undefined ? 'expression' : 'value' }],
    write: (rule, [form]) => { delete params(rule).from_value.target_url[form.target === 'value' ? 'expression' : 'value']; },
    check: ([form]) => (form.target === 'value' && !/^https?:\/\/./i.test(String(form['action_parameters.from_value.target_url.value']).trim()) ? 'Start the new address with https:// or http://.' : null),
    fits: (rule) => !!rule.action_parameters?.from_value,
    tell: (rule) => { const to = rule.action_parameters?.from_value; return to ? `${to.status_code ? `${to.status_code} to` : 'To'} ${to.target_url?.value ?? to.target_url?.expression ?? ''}` : actionName(rule); },
  },
  cacheRules(span, actionName),
  cacheResponseRules(span, actionName),
  {
    id: 'rewrites', phase: 'http_request_transform', title: 'URL rewrites', about: 'Change the path or query before the request reaches your server.', where: 'rules', action: 'rewrite', needs: 'Zone Transform Rules', add: 'Add rewrite',
    fields: [
      { path: 'pathBy', label: 'Path', type: 'select', options: [['keep', 'Leave as it is'], ['value', 'Replace with fixed text'], ['expression', 'Build from the request']], value: 'value' },
      { path: 'action_parameters.uri.path.value', label: 'New path', placeholder: '/index.html', when: (f) => f.pathBy === 'value' },
      { path: 'action_parameters.uri.path.expression', label: 'New path, as an expression', type: 'area', placeholder: 'concat("/archive", http.request.uri.path)', when: (f) => f.pathBy === 'expression' },
      { path: 'queryBy', label: 'Query string', type: 'select', options: [['keep', 'Leave as it is'], ['value', 'Replace with fixed text'], ['expression', 'Build from the request'], ['remove', 'Remove']], value: 'keep' },
      { path: 'action_parameters.uri.query.value', label: 'New query string', placeholder: 'page=1', when: (f) => f.queryBy === 'value' },
      { path: 'action_parameters.uri.query.expression', label: 'New query string, as an expression', type: 'area', placeholder: 'concat("from=", http.host)', when: (f) => f.queryBy === 'expression' },
    ],
    read: (rule) => {
      const by = (part?: Row) => (!part ? 'keep' : part.expression !== undefined ? 'expression' : 'value');
      const { path, query } = rule.action_parameters?.uri ?? {};
      return [{ ...rule, pathBy: by(path), queryBy: query?.value === '' ? 'remove' : by(query) }];
    },
    write: (rule, [form]) => {
      const uri = (params(rule).uri ??= {});
      for (const [part, by] of [['path', form.pathBy], ['query', form.queryBy]] as const) {
        if (by === 'keep') delete uri[part];
        else if (by === 'remove') uri[part] = { value: '' };
        else delete uri[part][by === 'value' ? 'expression' : 'value'];
      }
    },
    check: ([form]) => (form.pathBy === 'keep' && form.queryBy === 'keep' ? 'Change the path or the query string.' : null),
    tell: (rule) => {
      const { path, query } = rule.action_parameters?.uri ?? {};
      return [path && `Path to ${path.value ?? path.expression}`, query && (query.value === '' ? 'Query removed' : `Query to ${query.value ?? query.expression}`)].filter(Boolean).join(', ') || actionName(rule);
    },
  },
  headers('request-headers', 'http_request_late_transform', 'Request headers', 'Change headers on the way to your server.', 'X-Source'),
  headers('response-headers', 'http_response_headers_transform', 'Response headers', 'Change headers on the way to visitors.', 'X-Frame-Options'),
  {
    id: 'origin', phase: 'http_request_origin', title: 'Origin rules', about: 'Send matching requests to another server or port.', where: 'rules', action: 'route', needs: 'Origin',
    hint: 'Free, Pro and Business can change the port. The other settings need Enterprise.',
    fields: [
      { path: 'action_parameters.origin.port', label: 'Port', type: 'number', placeholder: '8443', optional: true },
      { path: 'action_parameters.origin.host', label: 'Server', placeholder: 'other.example.com', optional: true, hint: 'Enterprise plan' },
      { path: 'action_parameters.host_header', label: 'Host header', placeholder: 'other.example.com', optional: true, hint: 'Enterprise plan' },
      { path: 'action_parameters.sni.value', label: 'Server name for TLS (SNI)', placeholder: 'other.example.com', optional: true, hint: 'Enterprise plan' },
    ],
    check: ([f]) => {
      if (Object.values(f).every((v) => !String(v).trim())) return 'Change at least one setting.';
      const port = String(f['action_parameters.origin.port']).trim();
      return port && !(/^\d+$/.test(port) && Number(port) >= 1 && Number(port) <= 65535) ? 'Port must be a whole number from 1 to 65535.' : null;
    },
    tell: (rule) => {
      const { origin, host_header, sni } = rule.action_parameters ?? {};
      return [origin?.host && `Server ${origin.host}`, origin?.port && `Port ${origin.port}`, host_header && `Host header ${host_header}`, sni?.value && `SNI ${sni.value}`].filter(Boolean).join(', ') || actionName(rule);
    },
  },
  settings(),
  {
    id: 'compression', phase: 'http_response_compression', title: 'Compression', about: 'Choose how answers to visitors are compressed.', where: 'rules', action: 'compress_response', needs: 'Response Compression',
    fields: [{
      path: 'action_parameters.algorithms', label: 'Compression', type: 'select', value: 'auto', to: ((v: string) => v.split(',').map((name) => ({ name }))) as never, back: ((v: Row[]) => v.map((a) => a.name).join(',')) as never,
      options: [['auto', 'Whatever the browser supports'], ['zstd,auto', 'Zstandard first'], ['brotli,auto', 'Brotli first'], ['gzip,auto', 'Gzip first'], ['default', "Cloudflare's default"], ['none', 'No compression']],
    }],
    tell: (rule) => { const names = (rule.action_parameters?.algorithms ?? []).map((a: Row) => a.name); return names[0] === 'none' ? 'No compression' : names.length ? `Use ${names.join(', then ')}` : actionName(rule); },
  },
  {
    id: 'errors', phase: 'http_custom_errors', title: 'Error page rules', about: 'Show your own page when your server or Cloudflare answers with an error. Needs a paid plan.', where: 'rules', action: 'serve_error', needs: 'Custom Errors', add: 'Add error page',
    fields: [
      { path: 'from', label: 'Page', type: 'select', options: [['content', 'Written here'], ['asset', 'A saved error page']], value: 'content' },
      { path: 'action_parameters.content_type', label: 'Type of page', type: 'select', options: [['text/html', 'HTML'], ['text/plain', 'Text'], ['application/json', 'JSON'], ['text/xml', 'XML']], value: 'text/html' },
      { path: 'action_parameters.status_code', label: 'Status code', type: 'number', optional: true, hint: 'From 400 to 999. Empty keeps the original one.' },
      { path: 'action_parameters.asset_name', label: 'Name of the saved page', placeholder: '500_error_template', when: (f) => f.from === 'asset' },
      { path: 'action_parameters.content', label: 'Content', type: 'area', placeholder: '<h1>We will be right back</h1>', when: (f) => f.from === 'content' },
    ],
    read: (rule) => [{ ...rule, from: rule.action_parameters?.asset_name !== undefined ? 'asset' : 'content' }],
    write: (rule, [form]) => { delete params(rule)[form.from === 'asset' ? 'content' : 'asset_name']; },
    tell: (rule) => { const p = rule.action_parameters ?? {}; return `${p.asset_name ? `Show ${p.asset_name}` : 'Show my own page'}${p.status_code ? ` with code ${p.status_code}` : ''}`; },
  },
];

function headers(id: string, phase: string, title: string, about: string, placeholder: string): Phase {
  const kept = (f: Form) => f.operation !== 'remove';
  return {
    id, phase, title, about, where: 'rules', action: 'rewrite', needs: 'Zone Transform Rules', many: 'Another header',
    fields: [
      { path: 'operation', label: 'Change', type: 'select', options: [['set', 'Set'], ['add', 'Add'], ['remove', 'Remove']], value: 'set' },
      { path: 'header', label: 'Header', placeholder },
      { path: 'by', label: 'Value is', type: 'select', options: [['value', 'Fixed text'], ['expression', 'An expression']], value: 'value', when: kept },
      { path: 'value', label: 'Value', when: (f) => kept(f) && f.by === 'value' },
      { path: 'expression', label: 'Expression', placeholder: 'ip.src.country', when: (f) => kept(f) && f.by === 'expression' },
    ],
    read: (rule) => Object.entries(rule.action_parameters?.headers ?? {}).map(([header, change]) => ({ header, ...(change as Row), by: (change as Row).expression !== undefined ? 'expression' : 'value' })),
    write: (rule, forms) => {
      params(rule).headers = Object.fromEntries(forms.map((f) => [String(f.header).trim(), kept(f) ? { operation: f.operation, [String(f.by)]: String(f[String(f.by)]).trim() } : { operation: 'remove' }]));
    },
    check: (forms) => {
      const names = forms.map((f) => String(f.header).trim().toLowerCase());
      const bad = names.find((n) => /[^\w!#$%&'*+.^`|~-]/.test(n)), twice = names.find((n, i) => names.indexOf(n) !== i);
      return bad ? `“${bad}” is not a header name. Header names have no spaces or colons.` : twice ? `The header “${twice}” is listed twice.` : null;
    },
    fits: (rule) => Object.keys(rule.action_parameters?.headers ?? {}).length > 0 && !rule.action_parameters.uri,
    tell: (rule) => Object.entries((rule.action_parameters?.headers ?? {}) as Record<string, Row>).map(([name, h]) => `${h.operation === 'remove' ? 'Remove' : h.operation === 'add' ? 'Add' : 'Set'} ${name}`).join(', ') || actionName(rule),
  };
}

function settings(): Phase {
  const pick = (name: string, label: string, options: [string, string][], to?: unknown): Field => ({ path: `action_parameters.${name}`, label, type: 'select', options, optional: true, placeholder: 'Same as the domain', ...(to ? { to: to as never, back: text } : {}) });
  const onOff = (name: string, label: string) => pick(name, label, [['true', 'On'], ['false', 'Off']], isTrue);
  // Cloudflare only offers to turn these off.
  const off = (name: string, label: string) => pick(name, label, [['true', 'Off']], isTrue);
  const fields = [
    pick('security_level', 'Security level', [['under_attack', 'Under attack'], ['essentially_off', 'Essentially off']]),
    pick('ssl', 'Encryption to your server', [['off', 'Off'], ['flexible', 'Flexible'], ['full', 'Full'], ['strict', 'Full (strict)'], ['origin_pull', 'Strict, always HTTPS (Enterprise)']]),
    onOff('bic', 'Browser integrity check'), onOff('automatic_https_rewrites', 'Automatic HTTPS rewrites'), onOff('opportunistic_encryption', 'Opportunistic encryption'), onOff('email_obfuscation', 'Hide email addresses'),
    onOff('hotlink_protection', 'Hotlink protection'), onOff('rocket_loader', 'Rocket Loader'), onOff('fonts', 'Cloudflare Fonts'), pick('polish', 'Image compression (Polish)', [['off', 'Off'], ['lossless', 'Lossless'], ['lossy', 'Lossy']]),
    onOff('server_side_excludes', 'Server-side excludes'), onOff('content_converter', 'Markdown for AI agents'), onOff('redirects_for_ai_training', 'Send AI training crawlers to the main address of a page'),
    pick('request_body_buffering', 'Wait for the whole request', [['standard', 'Only the beginning, for security checks'], ['full', 'All of it'], ['none', 'No, without security checks of the content']]), pick('response_body_buffering', 'Wait for the whole answer', [['standard', 'Only the beginning'], ['none', 'No, and change nothing in it']]),
    off('disable_rum', 'Web Analytics'), off('disable_zaraz', 'Zaraz'), off('disable_google_tag_gateway', 'Google tag gateway'), off('disable_pay_per_crawl', 'Pay per crawl'),
  ];
  const label = (field: Field, value: unknown) => field.options!.find(([id]) => id === String(value))?.[1] ?? String(value);
  return {
    id: 'settings', phase: 'http_config_settings', title: 'Settings by URL', about: 'Give some pages other settings than the rest of the domain.', where: 'rules', action: 'set_config', needs: 'Config Settings', fields,
    check: ([form]) => (Object.values(form).every((v) => !v) ? 'Change at least one setting.' : null),
    fits: (rule) => fields.some((f) => rule.action_parameters?.[f.path.split('.')[1]] !== undefined),
    tell: (rule) => fields.flatMap((f) => { const v = rule.action_parameters?.[f.path.split('.')[1]]; return v === undefined ? [] : [`${f.label}: ${label(f, v).toLowerCase()}`]; }).join(', ') || actionName(rule),
  };
}

/** WAF rulesets that Cloudflare maintains. A domain can run each of them once. */
export const MANAGED: Record<string, string> = {
  efb7b8c949ac4650a09736fc376e9aee: 'Cloudflare Managed Ruleset',
  '4814384a9e5d4991b9815dcfc25d2f1f': 'Cloudflare OWASP Core Ruleset',
  c2e184081120413c86c3ab7e14069605: 'Cloudflare Exposed Credentials Check',
  '77454fe2d30c4220b5701f6fdfb893ba': 'Cloudflare Free Managed Ruleset',
};

/** Managed rulesets are run by ordinary rules, so they are edited like the others. */
export const managed = (rulesets: [string, string][]): Phase => ({
  id: 'managed', phase: 'http_request_firewall_managed', title: 'Managed rules', about: 'Cloudflare writes these rules and updates them when new attacks appear. Add a ruleset to use it on this domain.', where: 'security', action: 'execute', needs: 'Zone WAF', add: 'Add ruleset',
  fields: [
    { path: 'action_parameters.id', label: 'Ruleset', type: 'select', options: rulesets, value: rulesets[0]?.[0] ?? '' },
    { path: 'action_parameters.overrides.action', label: 'Action', type: 'select', options: [['managed_challenge', 'Managed challenge'], ['block', 'Block'], ['js_challenge', 'JavaScript challenge'], ['challenge', 'Interactive challenge'], ['log', 'Log only']], optional: true, placeholder: 'What Cloudflare chose for each rule', hint: 'Used for all rules of the ruleset' },
  ],
  tell: (rule) => {
    if (rule.action !== 'execute') return actionName(rule);
    const { id, overrides = {} } = rule.action_parameters ?? {};
    const single = (overrides.rules?.length ?? 0) + (overrides.categories?.length ?? 0);
    return [rulesets.find(([r]) => r === id)?.[1] ?? MANAGED[id] ?? id, overrides.action && `always ${(ACTIONS[overrides.action] ?? overrides.action).toLowerCase()}`, overrides.enabled === false && 'rules off', single && `${single} ${single === 1 ? 'exception' : 'exceptions'}`].filter(Boolean).join(', ');
  },
});

/** Requests that managed rules do not look at. `chosen` keeps the rules as lines, because the form shows them by name. */
export const exceptions = (rulesets: [string, string][]): Phase => ({
  id: 'exceptions', phase: 'http_request_firewall_managed', title: 'Exceptions', about: 'Requests that some or all managed rules leave alone, for example because a rule blocked something that is harmless.', where: 'security', action: 'skip', needs: 'Zone WAF', add: 'Add exception',
  hint: 'An exception belongs before the rulesets that it is about, so a new one goes to the top.',
  fields: [
    { path: 'what', label: 'Skip', type: 'select', options: [['rules', 'Single rules'], ['rulesets', 'Whole rulesets'], ['all', 'All managed rules']], value: 'rules' },
    { path: 'chosen', label: 'Rules to skip', type: 'lines', when: (f) => f.what === 'rules' },
    { path: 'action_parameters.rulesets', label: 'Rulesets to skip', type: 'checks', options: rulesets, when: (f) => f.what === 'rulesets' },
    { path: 'logging.enabled', label: 'List skipped requests under Events', type: 'switch', value: true },
  ],
  read: (rule) => { const { ruleset, rulesets: sets, rules } = rule.action_parameters ?? {}; return [{ ...rule, logging: rule.logging ?? { enabled: true }, what: ruleset ? 'all' : sets ? 'rulesets' : 'rules', chosen: ruleLines(rules) }]; },
  write: (rule, [form]) => {
    const to = params(rule), keep = form.what === 'all' ? 'ruleset' : form.what === 'rulesets' ? 'rulesets' : 'rules';
    for (const name of ['ruleset', 'rulesets', 'rules']) if (name !== keep) delete to[name];
    if (keep === 'ruleset') to.ruleset = 'current';
    if (keep === 'rules') to.rules = rulesFrom(String(form.chosen).split('\n').filter(Boolean));
  },
  fits: (rule) => ['ruleset', 'rulesets', 'rules'].some((k) => rule.action_parameters?.[k] !== undefined) && !rule.action_parameters.phases && !rule.action_parameters.products,
  tell: actionName,
});
