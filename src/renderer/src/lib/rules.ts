import type { Phase } from '../data/phases';
import { country } from './format';
import { createBody, formProblem, getPath, setPath, toForm, visible, type Form, type Row } from './resource';

export interface Rule extends Row {
  id: string;
  version?: string;
}
export interface Ruleset {
  id: string;
  name?: string;
  kind?: string;
  phase?: string;
  rules?: Rule[];
}

/* ---------- Conditions in Cloudflare's Rules language ---------- */

export type Op = 'eq' | 'ne' | 'contains' | '!contains' | 'starts' | '!starts' | 'ends' | '!ends' | 'wildcard' | '!wildcard' | 'in' | '!in' | 'lt' | 'ge' | 'gt' | 'le' | 'yes' | 'no';
export interface Condition {
  /** As written in the expression, so an older name of a field stays. */
  field: string;
  op: Op;
  values: string[];
}
/** Conditions in a group are joined by "and", groups by "or". */
export type Groups = Condition[][];

type Kind = 'text' | 'method' | 'country' | 'ip' | 'number' | 'flag';
export interface RuleField {
  id: string;
  label: string;
  kind: Kind;
  placeholder?: string;
  /** Older name of the same field. */
  alias?: string;
  /** For flags: how the two states read. */
  say?: [yes: string, no: string];
  /** Phases that run late enough to know this. */
  phases?: string[];
  /** Phases that do not know this, by Cloudflare's lists of fields. */
  not?: string[];
}

const RESPONSE = ['http_response_headers_transform', 'http_response_compression', 'http_custom_errors', 'http_response_cache_settings'];
/** The rules about the cache know little about the visitor. */
const CACHE = ['http_request_cache_settings', 'http_response_cache_settings'];
export const FIELDS: RuleField[] = [
  { id: 'http.request.uri.path', label: 'URL path', kind: 'text', placeholder: '/admin' },
  { id: 'http.host', label: 'Hostname', kind: 'text', placeholder: 'www.example.com' },
  { id: 'http.request.full_uri', label: 'Full URL', kind: 'text', placeholder: 'https://example.com/shop/*' },
  { id: 'http.request.uri.query', label: 'Query string', kind: 'text', placeholder: 'preview=1' },
  { id: 'http.request.uri.path.extension', label: 'File extension', kind: 'text', placeholder: 'jpg' },
  { id: 'http.request.method', label: 'Request method', kind: 'method' },
  { id: 'ip.src.country', label: 'Country', kind: 'country', alias: 'ip.geoip.country', not: CACHE },
  { id: 'ip.src', label: 'IP address', kind: 'ip', placeholder: '203.0.113.7', not: CACHE },
  { id: 'ip.src.asnum', label: 'Network (AS number)', kind: 'number', placeholder: '64500', alias: 'ip.geoip.asnum', not: CACHE.slice(1) },
  { id: 'http.user_agent', label: 'User agent', kind: 'text', placeholder: 'curl/' },
  { id: 'http.referer', label: 'Referrer', kind: 'text', placeholder: 'https://example.org/' },
  { id: 'http.cookie', label: 'Cookie', kind: 'text', placeholder: 'session=' },
  { id: 'cf.client.bot', label: 'Known bot', kind: 'flag', say: ['known bot', 'not a known bot'], not: CACHE },
  { id: 'ssl', label: 'HTTPS', kind: 'flag', say: ['uses HTTPS', 'does not use HTTPS'], not: CACHE.slice(1) },
  { id: 'http.response.code', label: 'Status code', kind: 'number', placeholder: '404', phases: RESPONSE },
  { id: 'http.response.content_type.media_type', label: 'Content type', kind: 'text', placeholder: 'text/html', phases: ['http_response_compression'] },
];
export const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];

const TEXT: Op[] = ['eq', 'ne', 'contains', '!contains', 'starts', '!starts', 'ends', '!ends', 'wildcard', '!wildcard', 'in', '!in'];
const PICK: Op[] = ['eq', 'ne', 'in', '!in'];
export const OPS: Record<Kind, Op[]> = { text: TEXT, method: PICK, country: PICK, ip: PICK, number: [...PICK, 'lt', 'le', 'gt', 'ge'], flag: ['yes', 'no'] };
export const OP_LABELS: Record<Op, string> = {
  eq: 'is', ne: 'is not', contains: 'contains', '!contains': 'does not contain', starts: 'starts with', '!starts': 'does not start with', ends: 'ends with', '!ends': 'does not end with',
  wildcard: 'matches pattern', '!wildcard': 'does not match pattern', in: 'is one of', '!in': 'is not one of', lt: 'is below', le: 'is at most', gt: 'is above', ge: 'is at least', yes: 'yes', no: 'no',
};
const OPPOSITE: Record<string, Op> = { eq: 'ne', ne: 'eq', lt: 'ge', ge: 'lt', gt: 'le', le: 'gt', yes: 'no', no: 'yes' };
const opposite = (op: Op) => OPPOSITE[op] ?? ((op[0] === '!' ? op.slice(1) : `!${op}`) as Op);
export const many = (op: Op) => op === 'in' || op === '!in';

export const fieldOf = (id: string) => FIELDS.find((f) => f.id === id || f.alias === id);
export const fieldsFor = (phase: string) => FIELDS.filter((f) => (!f.phases || f.phases.includes(phase)) && !f.not?.includes(phase));

/** Text in double quotes. Only these two characters are special there. */
export const quote = (text: string) => `"${text.replace(/[\\"]/g, '\\$&')}"`;
/** Text without any special characters: r#"…"#, with as many # as the text makes necessary. */
export function raw(text: string): string {
  let marks = '';
  while (text.includes(`"${marks}`)) marks += '#';
  return `r${marks}"${text}"${marks}`;
}

function write({ field, op, values }: Condition): string {
  const kind = fieldOf(field)?.kind ?? 'text';
  const literal = (v: string) => (kind === 'ip' || kind === 'number' ? v : quote(v));
  const value = literal(values[0] ?? '');
  switch (op) {
    case 'yes': return field;
    case 'no': return `not ${field}`;
    case 'starts': case 'ends': return `${op}_with(${field}, ${value})`;
    case 'in': return `${field} in {${values.map(literal).join(' ')}}`;
    // In a pattern \* is a literal star, which needs a second level of escaping between plain quotes.
    case 'wildcard': return `${field} wildcard ${/[\\"]/.test(values[0] ?? '') ? raw(values[0]) : value}`;
    default: return op[0] === '!' ? `not ${write({ field, op: op.slice(1) as Op, values })}` : `${field} ${op} ${value}`;
  }
}

/** The expression for the conditions, laid out as Cloudflare's own dashboard does it. */
export const toExpression = (groups: Groups) => groups.map((g) => `(${g.map(write).join(' and ')})`).join(' or ');

type Token = { is: 'text'; value: string; plain: boolean } | { is: 'word' | 'sign'; value: string };
const SIGNS: Record<string, string> = { '==': 'eq', '!=': 'ne', '<=': 'le', '>=': 'ge', '<': 'lt', '>': 'gt', '&&': 'and', '||': 'or', '^^': 'xor', '!': 'not', '~': 'matches' };

function tokens(expression: string): Token[] | null {
  const list: Token[] = [];
  const next = /\s+|r(#*)"([\s\S]*?)"\1|"((?:[^"\\]|\\[\s\S])*)"|([(){},]|==|!=|<=|>=|&&|\|\||\^\^|[<>!~])|([^\s(){},"!=<>&|^~]+)/y;
  while (next.lastIndex < expression.length) {
    const match = next.exec(expression);
    if (!match) return null;
    const [, , verbatim, quoted, sign, word] = match;
    if (verbatim !== undefined) list.push({ is: 'text', value: verbatim, plain: false });
    else if (quoted !== undefined) {
      if (/\\[^\\"]/.test(quoted.replace(/\\\\/g, ''))) return null;
      list.push({ is: 'text', value: quoted.replace(/\\([\\"])/g, '$1'), plain: true });
    } else if (sign) list.push(sign in SIGNS ? { is: 'word', value: SIGNS[sign] } : { is: 'sign', value: sign });
    else if (word) list.push({ is: 'word', value: word });
  }
  return list;
}

const DETAILED = Symbol('more than the builder can show');

/** The conditions of an expression, or null when they cannot be shown without changing its meaning. */
export function toGroups(expression: string): Groups | null {
  const list = tokens(expression);
  if (!list?.length) return null;
  let at = 0;
  const peek = (value: string) => list[at]?.is !== 'text' && list[at]?.value === value;
  const take = (value: string) => { if (!peek(value)) throw DETAILED; at++; };
  const literal = (kind: Kind, op?: Op): string => {
    const token = list[at++];
    const bare = kind === 'ip' || kind === 'number';
    if (!token || (bare ? token.is !== 'word' || !/^[\da-f]/i.test(token.value) && token.value[0] !== ':' : token.is !== 'text')) throw DETAILED;
    // Unclear between plain quotes: is this backslash part of the text or of the pattern?
    if (op === 'wildcard' && token.is === 'text' && token.plain && token.value.includes('\\')) throw DETAILED;
    return token.value;
  };
  const name = (): RuleField & { written: string } => {
    const token = list[at++];
    const field = token?.is === 'word' ? fieldOf(token.value) : undefined;
    if (!field) throw DETAILED;
    return { ...field, written: token.value };
  };
  const single = (): Condition => {
    const start = list[at];
    if (start?.is === 'word' && (start.value === 'starts_with' || start.value === 'ends_with')) {
      at++;
      take('(');
      const field = name();
      take(',');
      const value = literal(field.kind);
      take(')');
      if (field.kind !== 'text') throw DETAILED;
      return { field: field.written, op: start.value === 'starts_with' ? 'starts' : 'ends', values: [value] };
    }
    const { kind, written: field } = name();
    if (kind === 'flag') return { field, op: 'yes', values: [] };
    const op = list[at++];
    if (op?.is !== 'word' || !OPS[kind].includes(op.value as Op) || op.value === 'starts' || op.value === 'ends') throw DETAILED;
    if (op.value !== 'in') return { field, op: op.value as Op, values: [literal(kind, op.value as Op)] };
    const values: string[] = [];
    take('{');
    while (!peek('}')) values.push(literal(kind));
    take('}');
    if (!values.length) throw DETAILED;
    return { field, op: 'in', values };
  };
  /** "not" binds tighter than "and", which binds tighter than "or". */
  const unary = (): Groups => {
    if (peek('not')) {
      at++;
      const inner = unary();
      if (inner.length > 1 || inner[0].length > 1) throw DETAILED;
      return [[{ ...inner[0][0], op: opposite(inner[0][0].op) }]];
    }
    if (!peek('(')) return [[single()]];
    at++;
    const inner = either();
    take(')');
    return inner;
  };
  const all = (): Groups => {
    let found = unary();
    while (peek('and')) {
      at++;
      const more = unary();
      if (found.length > 1 || more.length > 1) throw DETAILED;
      found = [[...found[0], ...more[0]]];
    }
    return found;
  };
  const either = (): Groups => {
    const found = all();
    while (peek('or')) { at++; found.push(...all()); }
    return found;
  };
  try {
    const groups = either();
    return at === list.length ? groups : null;
  } catch (problem) {
    if (problem === DETAILED) return null;
    throw problem;
  }
}

export const everything = (expression: string) => /^\s*\(*\s*true\s*\)*\s*$/.test(expression);

const V4 = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;
const ADDRESS = (v: string) => V4.test(v) || (/^[\da-f:.]+$/i.test(v) && isV6(v));
function isV6(v: string): boolean {
  const [head, tail, ...rest] = v.split('::');
  const last = v.slice(v.lastIndexOf(':') + 1);
  const parts = [head, tail].filter(Boolean).flatMap((side) => side!.split(':'));
  if (last.includes('.')) { if (!V4.test(last)) return false; parts.splice(-1, 1, '0', '0'); }
  return !rest.length && parts.every((p) => /^[\da-f]{1,4}$/i.test(p)) && (tail === undefined ? parts.length === 8 : parts.length < 8);
}
/** An address, a CIDR range or two addresses with ".." between them. */
export function ipProblem(value: string, range: boolean): string | null {
  const [from, to, ...rest] = value.split('..');
  const [address, bits, ...more] = value.split('/');
  if (ADDRESS(value)) return null;
  const isRange = (bits !== undefined && !more.length && ADDRESS(address) && /^\d+$/.test(bits) && Number(bits) <= (V4.test(address) ? 32 : 128)) || (to !== undefined && !rest.length && ADDRESS(from) && ADDRESS(to));
  if (!isRange) return `“${value}” is not an IP address.`;
  return range ? null : `“${value}” is a range. Choose “is one of” for ranges.`;
}

/** The first problem with the conditions, or null. */
export function groupsProblem(groups: Groups): string | null {
  for (const { field: id, op, values } of groups.flat()) {
    const field = fieldOf(id);
    if (!field || field.kind === 'flag') continue;
    if (!values.length || values.some((v) => !v.trim())) return `Enter a value for ${field.label}.`;
    for (const value of values) {
      if (field.kind === 'ip') { const problem = ipProblem(value, many(op)); if (problem) return problem; }
      if (field.kind === 'number' && !(many(op) ? /^\d+(\.\.\d+)?$/ : /^\d+$/).test(value)) return `${field.label} must be a whole number.`;
      if (op.endsWith('wildcard')) {
        const rest = value.replace(/\\[\\*]/g, '');
        if (rest.includes('\\')) return 'In a pattern, write \\\\ for a backslash and \\* for a star.';
        if (rest.includes('**')) return 'A pattern cannot contain two stars in a row.';
      }
    }
  }
  return null;
}

/** One condition in words. */
export function say({ field: id, op, values }: Condition): string {
  const field = fieldOf(id)!;
  if (field.kind === 'flag') return field.say![op === 'yes' ? 0 : 1];
  const show = (v: string) => (field.kind === 'country' ? (/^[A-Z]{2}$/.test(v) && v !== 'XX' && country(v) !== 'Unknown' ? country(v) : v) : field.kind === 'text' ? `“${v}”` : v);
  const label = /^[A-Z][a-z]/.test(field.label) ? field.label[0].toLowerCase() + field.label.slice(1) : field.label;
  return `${label} ${OP_LABELS[many(op) && values.length === 1 ? (op === 'in' ? 'eq' : 'ne') : op]} ${values.map(show).join(', ')}`;
}
/** A readable form of the expression, or null if only the expression itself says it. */
export function inWords(expression: string): string | null {
  if (everything(expression)) return 'Every request';
  const text = toGroups(expression)?.map((g) => g.map(say).join(' and ')).join(', or ');
  return text ? text[0].toUpperCase() + text.slice(1) : null;
}

/* ---------- Rules ---------- */

/** A change replaces the whole rule, so everything that Cloudflare accepts in a rule is sent back. */
const KEEP = ['action', 'action_parameters', 'description', 'enabled', 'expression', 'ratelimit', 'logging', 'ref', 'exposed_credential_check'];
export function definition(rule: Row): Row {
  return Object.fromEntries(KEEP.filter((k) => rule[k] !== undefined && rule[k] !== null).map((k) => [k, structuredClone(rule[k])]));
}

const actionField = (phase: Phase) => phase.fields.find((f) => f.path === 'action');
/** Whether the form can show the rule without hiding what it does. */
export function fits(phase: Phase, rule: Row): boolean {
  const known = phase.action ? rule.action === phase.action : actionField(phase)?.options?.some(([id]) => id === rule.action);
  return !!known && (phase.fits?.(rule) ?? true);
}

const read = (phase: Phase, rule: Row) => phase.read?.(structuredClone(rule)) ?? [rule];
/** Values of the form for a rule, or for a new one. */
export function toForms(phase: Phase, rule?: Row): Form[] {
  if (!rule) return [toForm(phase.fields)];
  const fresh = toForm(phase.fields);
  return read(phase, rule).map((row) => {
    const form = toForm(phase.fields, row);
    const shown = visible(phase.fields, form, 'edit');
    // Fields that only appear after another choice start with their default.
    for (const f of phase.fields) if (!shown.includes(f) && (form[f.path] === '' || (Array.isArray(form[f.path]) && !(form[f.path] as string[]).length))) form[f.path] = fresh[f.path];
    return form;
  });
}

/** Some kinds of rule repeat their fields only after a certain choice. */
export const repeats = (phase: Phase, forms: Form[]) => (typeof phase.many === 'function' ? phase.many(forms[0]) : phase.many);

export function formsProblem(phase: Phase, all: Form[]): string | null {
  const forms = repeats(phase, all) ? all : all.slice(0, 1);
  for (const form of forms) {
    const problem = formProblem(phase.fields, form, 'create');
    if (problem) return problem;
  }
  return phase.check?.(forms) ?? null;
}

/** Sets or deletes a property, together with the objects around it that are empty then. */
function put(target: Row, path: string, value: unknown): void {
  if (value !== undefined) return setPath(target, path, value);
  const parts = path.split('.'), last = parts.pop()!, parent = parts.join('.');
  const owner = (parent ? getPath(target, parent) : target) as Row | undefined;
  if (!owner || typeof owner !== 'object') return;
  delete owner[last];
  if (parent && !Object.keys(owner).length) put(target, parent, undefined);
}

/** The rule to send. Whatever the form does not show stays as it is in `old`. */
export function ruleBody(phase: Phase, forms: Form[], head: { description: string; expression: string }, old?: Row): Row {
  const [form] = forms;
  const action = phase.action ?? (form.action as string);
  const rule: Row = old ? definition(old) : { enabled: true };
  const same = old?.action === action;
  // Parameters belong to the action that they were made for.
  if (old && !same) delete rule.action_parameters;
  Object.assign(rule, { action, description: head.description.trim(), expression: head.expression.trim() });
  if (typeof phase.many !== 'string') {
    const before = old && toForm(phase.fields, read(phase, old)[0]);
    for (const field of visible(phase.fields, form, 'edit')) {
      const value = form[field.path];
      if (!field.path.includes('.') || value === null || (same && JSON.stringify(value) === JSON.stringify(before![field.path]))) continue;
      put(rule, field.path, getPath(createBody([{ ...field, when: undefined }], form), field.path));
    }
  }
  phase.write?.(rule, forms, old);
  return rule;
}

/** Reads a rule that was written as JSON. Throws an explanation. */
export function fromJson(text: string): Row {
  let rule: Row;
  try { rule = JSON.parse(text); } catch (e) { throw new Error(`This is not valid JSON. ${(e as Error).message}`); }
  if (!rule || typeof rule !== 'object' || Array.isArray(rule)) throw new Error('Write one rule, in curly brackets.');
  for (const name of ['action', 'expression']) if (typeof rule[name] !== 'string' || !rule[name].trim()) throw new Error(`The rule needs an "${name}".`);
  return rule;
}

/* ---------- Bot settings ---------- */

const READ_ONLY = ['using_latest_model', 'stale_zone_configuration'];
/** Older settings and the ones that took over from them. */
const REPLACED: Record<string, string[]> = { ai_bots_protection: ['ai_training', 'ai_search', 'ai_user'], is_robots_txt_managed: ['bot_preference_sync_enabled'] };
export const replaced = (settings: Row, name: string) => !!REPLACED[name]?.some((k) => settings[k] !== undefined);
/** The agents that Cloudflare lets one decide about by name. */
export const AGENTS: [id: string, name: string][] = [['openai_agent', 'Agents of OpenAI'], ['anthropic_agent', 'Agents of Anthropic'], ['google_agent', 'Agents of Google'], ['muse', 'Muse'], ['instinct', 'Instinct']];
/** One agent is changed beside the others. A change for all agents is one for each of them too, as in the dashboard of Cloudflare. */
export function withAgents(settings: Row, change: Row): Row {
  const now: Row | undefined = settings.ai_agents;
  if (change.ai_agents) return { ...change, ai_agents: { ...now, ...change.ai_agents } };
  return change.ai_user !== undefined && now ? { ...change, ai_agents: Object.fromEntries(Object.keys(now).map((id) => [id, change.ai_user])) } : change;
}
/** Everything that can be written, with one change. An older setting must not contradict the new one. */
export function botBody(settings: Row, change: Row): Row {
  return Object.fromEntries(Object.entries({ ...settings, ...change }).filter(([k, v]) => v !== null && v !== undefined && !READ_ONLY.includes(k) && (k in change || !replaced(settings, k))));
}
