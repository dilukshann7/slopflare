/** Dynamic routes of AI Gateway: a graph of steps from start to end. What it says, whether it can work, how it is drawn and how it is changed without losing anything. */
import { num } from './format';
import { lasting, providerName, usd } from './gateway';
import type { Row } from './resource';

export interface Step {
  id: string;
  type: string;
  properties?: Row;
  outputs: Record<string, { elementId: string }>;
}
export type Kind = 'model' | 'conditional' | 'rate' | 'percentage';
export const KINDS: [Kind, string][] = [['model', 'Model'], ['conditional', 'Condition'], ['rate', 'Limit'], ['percentage', 'Split']];

export interface Version { version_id: string; active: string; created_at: string; data: string; is_valid?: boolean }
export interface Route {
  id: string;
  name: string;
  elements?: Step[];
  version?: Version;
  deployment?: { deployment_id: string; version_id: string; created_at: string };
  created_at?: string;
  modified_at?: string;
}
/** Cloudflare writes true and false as words. */
export const isLive = (v: Pick<Version, 'active' | 'version_id'>, route?: Route) => (route?.deployment ? route.deployment.version_id === v.version_id : String(v.active) === 'true');

const isObject = (v: unknown): v is Row => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The steps of a version, which Cloudflare sends as text: the list itself, or an object that holds it. */
export function stepsOf(data: unknown): Step[] {
  let value = data;
  if (typeof data === 'string') { try { value = JSON.parse(data); } catch (e) { throw new Error(`This is not valid JSON. ${(e as Error).message}`); } }
  const list = Array.isArray(value) ? value : isObject(value) && Array.isArray(value.elements) ? value.elements : null;
  if (!list) throw new Error('Enter a list of steps, starting with [ and ending with ].');
  list.forEach((s, i) => {
    if (!isObject(s) || typeof s.id !== 'string' || !s.id || typeof s.type !== 'string') throw new Error(`Step ${i + 1} needs an "id" and a "type".`);
    if (!isObject(s.outputs)) throw new Error(`The step "${s.id}" needs "outputs". Use {} for the last step.`);
    for (const [name, to] of Object.entries(s.outputs)) if (!isObject(to) || typeof to.elementId !== 'string') throw new Error(`The output "${name}" of the step "${s.id}" needs an "elementId".`);
  });
  return list as Step[];
}

/* ---------- In words ---------- */

const label = (key: string) => key.replace(/^metadata\./, '');
const plain = (v: unknown) => (typeof v === 'string' ? `“${v}”` : v === null ? 'nothing' : typeof v === 'object' ? JSON.stringify(v) : String(v));
const WORDS: Record<string, string> = { $eq: 'is', $ne: 'is not', $contains: 'has', $gt: 'is over', $gte: 'is at least', $lt: 'is under', $lte: 'is at most' };

function ruleText(key: string, rule: unknown): string {
  if (!isObject(rule)) return `${label(key)} is ${plain(rule)}`;
  return Object.entries(rule).map(([op, v]) => (op === '$in' && Array.isArray(v) ? `${label(key)} is ${v.map(plain).join(' or ')}` : op === '$nin' && Array.isArray(v) ? `${label(key)} is not ${v.map(plain).join(' or ')}` : op === '$not' ? `not (${ruleText(key, v)})` : `${label(key)} ${WORDS[op] ?? op} ${plain(v)}`)).join(' and ');
}
/** A condition as a sentence. */
export function conditionText(conditions: unknown): string {
  if (!isObject(conditions) || !Object.keys(conditions).length) return 'nothing is set yet';
  const parts = Object.entries(conditions).map(([key, v]) => {
    if ((key === '$and' || key === '$or') && Array.isArray(v)) return v.map((c) => { const text = conditionText(c); return isObject(c) && Object.keys(c).some((k) => k === '$and' || k === '$or') ? `(${text})` : text; }).join(key === '$and' ? ' and ' : ' or ');
    if (key === '$not') return `not (${conditionText(v)})`;
    return ruleText(key, v);
  });
  return parts.join(' and ');
}

/** What a condition compares with. Cloudflare tells the text "5" from the number 5. */
export type ValueKind = 'text' | 'number' | 'yesno';
export interface Condition { key: string; op: '$eq' | '$ne' | '$contains' | '$in'; kind: ValueKind; value: string }
export const CONDITION_OPS: [Condition['op'], string][] = [['$eq', 'is'], ['$ne', 'is not'], ['$in', 'is one of'], ['$contains', 'is a list with']];
const kindOf = (v: unknown): ValueKind | null => (typeof v === 'string' ? 'text' : typeof v === 'number' ? 'number' : typeof v === 'boolean' ? 'yesno' : null);

/** The parts of a condition that a form can show without losing anything, or null. */
export function toCondition(conditions: unknown): Condition | null {
  if (!isObject(conditions)) return null;
  const [entry, ...more] = Object.entries(conditions);
  if (!entry || more.length || entry[0].startsWith('$')) return null;
  const rule: unknown = isObject(entry[1]) ? entry[1] : { $eq: entry[1] }, [first, ...others] = Object.entries(rule as Row);
  if (!first || others.length) return null;
  const [op, v] = first, key = label(entry[0]);
  if (op === '$in') return Array.isArray(v) && v.every((x) => typeof x === 'string' && x.trim() === x && x && !x.includes('\n')) ? { key, op, kind: 'text', value: v.join('\n') } : null;
  const kind = kindOf(v);
  if (!kind || !['$eq', '$ne', '$contains'].includes(op) || (op === '$contains' && kind !== 'text')) return null;
  return { key, op: op as Condition['op'], kind, value: String(v) };
}
export function fromCondition({ key, op, kind, value }: Condition): Row {
  const name = `metadata.${label(key.trim())}`;
  if (op === '$in') return { [name]: { $in: value.split('\n').map((v) => v.trim()).filter(Boolean) } };
  return { [name]: { [op]: op === '$contains' || kind === 'text' ? value : kind === 'number' ? (value.trim() ? Number(value) : NaN) : value === 'true' } };
}

/** What stands first and second on a step. */
export function describe(step: Step, nameOf: (provider: string) => string = providerName): { title: string; detail: string } {
  const p = step.properties ?? {};
  switch (step.type) {
    case 'start': return { title: 'Request', detail: '' };
    case 'end': return { title: 'Answer', detail: '' };
    case 'model': return { title: p.model || 'No model yet', detail: [p.provider ? nameOf(p.provider) : 'No provider yet', typeof p.timeout === 'number' && took(p.timeout), typeof p.retries === 'number' && (p.retries ? `${num(p.retries)} ${p.retries === 1 ? 'retry' : 'retries'}` : 'no retry')].filter(Boolean).join(', ') };
    case 'conditional': return { title: 'Condition', detail: `If ${conditionText(p.conditions)}` };
    case 'percentage': return { title: 'Split', detail: 'By chance' };
    case 'rate': return { title: p.limitType === 'cost' ? 'Budget' : 'Limit', detail: `${typeof p.limit !== 'number' ? '?' : p.limitType === 'cost' ? usd(p.limit) : `${p.limit.toLocaleString('en-US')} requests`} per ${typeof p.window === 'number' ? per(p.window) : '?'}, for each ${label(String(p.key ?? '')) || '?'}` };
    default: return { title: step.type, detail: 'Only shown as JSON' };
  }
}
const took = (ms: number) => (ms >= 1000 ? `${num(ms / 1000)} s` : `${num(ms)} ms`);
/** "hour" for 1 hour, but "2 hours". */
const per = (seconds: number) => lasting(seconds).replace(/^1 /, '');

const OUTPUTS: Record<string, string> = { 'conditional true': 'Yes', 'conditional false': 'No', 'model success': 'Works', 'model fallback': 'Fails', 'rate success': 'Under it', 'rate fallback': 'Over it', 'start next': '' };
export const outputName = (type: string, output: string) => OUTPUTS[`${type} ${output}`] ?? output;
/** The order in which outputs are drawn and listed. */
export function outputsOf(step: Step): [name: string, to: string][] {
  const order = ['next', 'true', 'success', 'false', 'fallback'];
  const list = Object.entries(step.outputs).map(([name, { elementId }]): [string, string] => [name, elementId]);
  return step.type === 'percentage' ? list.sort((a, b) => parseFloat(b[0]) - parseFloat(a[0])) : list.sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]));
}
/** Names for a list to choose from. The same name twice gets a number. */
export function stepNames(steps: Step[]): Map<string, string> {
  const names = new Map<string, string>(), seen = new Map<string, number>();
  for (const s of steps) {
    const { title, detail } = describe(s), text = s.type === 'conditional' || s.type === 'rate' ? `${title}: ${detail}` : title, n = (seen.get(text) ?? 0) + 1;
    seen.set(text, n);
    names.set(s.id, n > 1 ? `${text} (${n})` : text);
  }
  return names;
}

/** Every model that the route can use, once. */
export const modelsOf = (steps: Step[]) => [...new Map(steps.filter((s) => s.type === 'model').map((s) => [`${s.properties?.provider}/${s.properties?.model}`, { provider: String(s.properties?.provider ?? ''), model: String(s.properties?.model ?? '') }])).values()];

/* ---------- Whether it can work ---------- */

export function reachable(steps: Step[]): Set<string> {
  const byId = new Map(steps.map((s) => [s.id, s])), seen = new Set<string>(), queue = steps.filter((s) => s.type === 'start').map((s) => s.id);
  for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
    if (seen.has(id)) continue;
    seen.add(id);
    for (const { elementId } of Object.values(byId.get(id)?.outputs ?? {})) if (byId.has(elementId)) queue.push(elementId);
  }
  return seen;
}
/** Whether a way leads from one step to another. */
export function leadsTo(steps: Step[], from: string, to: string): boolean {
  const byId = new Map(steps.map((s) => [s.id, s])), seen = new Set<string>(), queue = [from];
  for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
    if (id === to) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    queue.push(...Object.values(byId.get(id)?.outputs ?? {}).map((o) => o.elementId));
  }
  return false;
}

export interface Problem { step?: string; text: string }
const NEEDED: Record<string, string[]> = { start: ['next'], conditional: ['true', 'false'], model: ['success'], rate: ['success'] };
const MOST_SHARES = 5;
/** What keeps the route from working. Steps that the app does not know are left alone. */
export function problemsOf(steps: Step[]): Problem[] {
  const out: Problem[] = [], ids = new Set<string>();
  const starts = steps.filter((s) => s.type === 'start');
  if (starts.length !== 1) out.push({ text: starts.length ? 'A route can have only one start.' : 'The route has no start.' });
  if (!steps.some((s) => s.type === 'end')) out.push({ text: 'The route has no end.' });
  for (const s of steps) {
    if (ids.has(s.id)) out.push({ step: s.id, text: `Two steps have the ID ${s.id}.` });
    ids.add(s.id);
  }
  for (const s of steps) {
    const p = s.properties ?? {}, { title } = describe(s), say = (text: string) => out.push({ step: s.id, text });
    for (const [name, to] of outputsOf(s)) if (!ids.has(to)) say(`${title}: the way “${outputName(s.type, name) || name}” leads to a step that does not exist.`);
    for (const name of NEEDED[s.type] ?? []) if (!s.outputs[name]) say(`${title}: the way “${outputName(s.type, name) || name}” is missing.`);
    if (s.type === 'model') {
      if (!String(p.provider ?? '').trim() || !String(p.model ?? '').trim()) say('A model step needs a provider and a model.');
      if (!(Number(p.timeout) > 0)) say(`${title}: the time to wait must be more than 0.`);
      if (!Number.isInteger(p.retries) || p.retries < 0) say(`${title}: the number of retries must be 0 or more.`);
    }
    if (s.type === 'rate') {
      if (!label(String(p.key ?? '')).trim()) say(`${title}: say which label the limit is counted for.`);
      if (!(Number(p.limit) > 0)) say(`${title}: the limit must be more than 0.`);
      if (!(Number(p.window) > 0)) say(`${title}: the time must be more than 0.`);
      if (!['count', 'cost'].includes(p.limitType)) say(`${title}: “limitType” must be count or cost.`);
    }
    if (s.type === 'conditional') {
      const simple = toCondition(p.conditions);
      if (!isObject(p.conditions) || !Object.keys(p.conditions).length || (simple && (!simple.key || !simple.value.trim() || (simple.kind === 'number' && !Number.isFinite(Number(simple.value)))))) say('A condition needs a label and a value to compare with.');
    }
    if (s.type === 'percentage') {
      const shares = Object.keys(s.outputs).map((k) => (/^\d+(\.\d+)?%$/.test(k) ? parseFloat(k) : NaN)), sum = shares.reduce((a, b) => a + b, 0);
      if (!shares.length || shares.some((n) => !(n > 0))) say('Split: every share must be a number over 0, such as 10%.');
      else if (Math.abs(sum - 100) > 0.001) say(`Split: the shares add up to ${num(sum)}%. They must add up to 100%.`);
      if (shares.length > MOST_SHARES) say('Split: there can be at most 5 ways.');
    }
  }
  const byId = new Map(steps.map((s) => [s.id, s]));
  // A loop would never come to an end.
  if (steps.some((s) => Object.values(s.outputs).some((o) => byId.has(o.elementId) && leadsTo(steps, o.elementId, s.id)))) out.push({ text: 'The route goes in a circle. Every way must come to an end.' });
  return out;
}
/** Steps that no way leads to. They do nothing, but Cloudflare may keep them. */
export const unused = (steps: Step[]) => { const seen = reachable(steps); return steps.filter((s) => !seen.has(s.id)); };

/* ---------- Changes ---------- */

const patch = (steps: Step[], id: string, change: (s: Step) => Step) => steps.map((s) => (s.id === id ? change(s) : s));
export const setProperties = (steps: Step[], id: string, change: Row) => patch(steps, id, (s) => ({ ...s, properties: { ...s.properties, ...change } }));
export const connect = (steps: Step[], id: string, output: string, to: string) => patch(steps, id, (s) => ({ ...s, outputs: { ...s.outputs, [output]: { ...s.outputs[output], elementId: to } } }));
/** New shares of a split, as [share, target]. */
export function setShares(steps: Step[], id: string, shares: [share: string, to: string][]): Step[] {
  const names = shares.map(([share]) => `${share.trim().replace(/\s*%$/, '')}%`);
  // Cloudflare names a way by its share, so the second one would replace the first.
  if (new Set(names).size < names.length) throw new Error('Two ways cannot have the same share, because Cloudflare names them by it. Use 49 and 51 in place of 50 and 50.');
  return patch(steps, id, (s) => ({ ...s, outputs: Object.fromEntries(shares.map(([, to], i) => [names[i], { elementId: to }])) }));
}

const START: Record<Kind, Row> = {
  model: { provider: '', model: '', timeout: 60_000, retries: 1 },
  conditional: { conditions: { 'metadata.plan': { $eq: '' } } },
  rate: { limitType: 'count', key: 'metadata.user_id', limit: 100, window: 3600 },
  percentage: {},
};
/** A name that no step has yet. */
function freeId(steps: Step[], kind: Kind): string {
  const ids = new Set(steps.map((s) => s.id)), name = { model: 'model', conditional: 'condition', rate: 'limit', percentage: 'split' }[kind];
  for (let n = 1; ; n++) if (!ids.has(`${name}_${n}`)) return `${name}_${n}`;
}
/** Puts a new step into a way. What came next follows it, so the route stays whole. */
export function insert(steps: Step[], from: string, output: string, kind: Kind): { steps: Step[]; id: string } {
  const next = steps.find((s) => s.id === from)!.outputs[output]?.elementId ?? steps.find((s) => s.type === 'end')?.id ?? '', id = freeId(steps, kind), to = { elementId: next };
  // A model that works has the answer. Without an end, the only thing left is what came next.
  const end = steps.find((s) => s.type === 'end')?.id ?? next;
  const outputs: Step['outputs'] = kind === 'model' ? { success: { elementId: end }, fallback: to } : kind === 'conditional' ? { true: to, false: { ...to } } : kind === 'rate' ? { success: to, fallback: { ...to } } : { '90%': to, '10%': { ...to } };
  const made: Step = { id, type: kind, ...(kind === 'percentage' ? {} : { properties: structuredClone(START[kind]) }), outputs };
  const at = steps.findIndex((s) => s.id === from) + 1;
  return { id, steps: connect([...steps.slice(0, at), made, ...steps.slice(at)], from, output, id) };
}
/** Where the ways go that led to a step which is taken out. */
const mainWay = (s: Step) => (s.type === 'model' ? (s.outputs.fallback ?? s.outputs.success) : (s.outputs.next ?? s.outputs.success ?? s.outputs.false ?? Object.values(s.outputs)[0]))?.elementId;
/** Takes a step out, and with it the steps that only it led to. */
export function removeStep(steps: Step[], id: string): { steps: Step[]; gone: Step[] } {
  const old = steps.find((s) => s.id === id)!, to = mainWay(old), before = reachable(steps);
  const left = steps.filter((s) => s.id !== id).map((s) => ({ ...s, outputs: Object.fromEntries(Object.entries(s.outputs).map(([name, o]) => [name, o.elementId === id && to ? { ...o, elementId: to } : o])) }));
  const now = reachable(left);
  return { steps: left.filter((s) => now.has(s.id) || !before.has(s.id)), gone: [old, ...left.filter((s) => before.has(s.id) && !now.has(s.id))] };
}

/** What is different in another version, in words. */
export function differences(old: Step[], next: Step[], nameOf: (provider: string) => string = providerName): string[] {
  const a = new Map(old.map((s) => [s.id, s])), b = new Map(next.map((s) => [s.id, s])), out: string[] = [];
  const say = (s: Step) => { const { title, detail } = describe(s, nameOf); return s.type === 'model' ? `the model ${title}` : `${title.toLowerCase()}${detail ? ` (${detail})` : ''}`; };
  const was = modelsOf(old), is = modelsOf(next), has = (list: typeof was, m: (typeof was)[number]) => list.some((x) => x.model === m.model && x.provider === m.provider);
  for (const m of is) if (!has(was, m)) out.push(`Uses the model ${m.model} from ${nameOf(m.provider)}, which it did not use before.`);
  for (const m of was) if (!has(is, m)) out.push(`Does not use the model ${m.model} from ${nameOf(m.provider)} any more.`);
  for (const s of next) if (s.type !== 'model' && s.type !== 'end' && s.type !== 'start' && !a.has(s.id)) out.push(`Adds: ${say(s)}.`);
  for (const s of old) if (s.type !== 'model' && s.type !== 'end' && s.type !== 'start' && !b.has(s.id)) out.push(`Removes: ${say(s)}.`);
  const first = (list: Step[]) => { const id = list.find((s) => s.type === 'start')?.outputs.next?.elementId, step = list.find((s) => s.id === id); return { id, text: step ? say(step) : 'nothing' }; };
  const from = first(old), to = first(next);
  if (from.id !== to.id && from.text !== to.text) out.push(`Begins with ${to.text}, before with ${from.text}.`);
  for (const s of next) {
    const before = a.get(s.id);
    if (!before || before.type !== s.type) continue;
    if (JSON.stringify(before.properties ?? {}) !== JSON.stringify(s.properties ?? {}) && !(s.type === 'model' && !has(was, modelsOf([s])[0]) && !has(is, modelsOf([before])[0]))) out.push(`Changes: ${say(before)} to ${say(s)}${s.type === 'model' ? `, ${describe(s, nameOf).detail}` : ''}.`);
    if (JSON.stringify(outputsOf(before)) !== JSON.stringify(outputsOf(s)) && s.type !== 'start') out.push(s.type === 'percentage' ? `Splits as ${outputsOf(s).map(([n]) => n).join(' / ')}, before as ${outputsOf(before).map(([n]) => n).join(' / ')}.` : `Goes on in another way after ${say(s)}.`);
  }
  // Two steps can look the same and still lead elsewhere.
  const plain = (list: Step[]) => JSON.stringify(list.map((s) => [s.id, s.type, s.properties ?? {}, outputsOf(s)]).sort());
  if (!out.length && plain(old) !== plain(next)) out.push('Its steps are linked in another way.');
  return [...new Set(out)];
}

/* ---------- New routes ---------- */

export type Template = 'fallback' | 'budget' | 'plan' | 'split';
export const TEMPLATES: { id: Template; label: string; text: string; first: string; second: string }[] = [
  { id: 'fallback', label: 'A second model if the first one fails', text: 'Requests go to the first model. If it does not answer, the second one gets them.', first: 'First model', second: 'If it fails' },
  { id: 'budget', label: 'A cheaper model after a budget is used up', text: 'Every user gets the first model until 5 dollars are used up on a day, and then the second one. Your app has to send the label user_id.', first: 'Within the budget', second: 'After that' },
  { id: 'plan', label: 'Different models for different customers', text: 'Requests with the label plan = paid go to the first model, all others to the second one.', first: 'For paying customers', second: 'For everybody else' },
  { id: 'split', label: 'Try a new model with some requests', text: 'One request out of ten goes to the second model.', first: 'For 90%', second: 'For 10%' },
];
/** "openai/gpt" as provider and model. Models of Workers AI start with @. */
export function splitModel(id: string): { provider: string; model: string } {
  const text = id.trim(), at = text.indexOf('/');
  if (text.startsWith('@')) return { provider: 'workers-ai', model: text };
  if (text.startsWith('workers-ai/')) return { provider: 'workers-ai', model: text.slice(11) };
  return at > 0 ? { provider: text.slice(0, at), model: text.slice(at + 1) } : { provider: '', model: text };
}
export function newRoute(template: Template, first: string, second: string): Step[] {
  const model = (id: string, name: string, fallback: string): Step => ({ id, type: 'model', properties: { ...splitModel(name), timeout: 60_000, retries: 1 }, outputs: { success: { elementId: 'end' }, fallback: { elementId: fallback } } });
  const start = (to: string): Step => ({ id: 'start', type: 'start', outputs: { next: { elementId: to } } }), a = { elementId: 'model_1' }, b = { elementId: 'model_2' };
  const middle: Record<Template, Step[]> = {
    fallback: [],
    budget: [{ id: 'limit_1', type: 'rate', properties: { limitType: 'cost', key: 'metadata.user_id', limit: 5, window: 86_400 }, outputs: { success: a, fallback: b } }],
    plan: [{ id: 'condition_1', type: 'conditional', properties: { conditions: { 'metadata.plan': { $eq: 'paid' } } }, outputs: { true: a, false: b } }],
    split: [{ id: 'split_1', type: 'percentage', outputs: { '90%': a, '10%': b } }],
  };
  return [start(middle[template][0]?.id ?? 'model_1'), ...middle[template], model('model_1', first, 'model_2'), model('model_2', second, 'end'), { id: 'end', type: 'end', outputs: {} }];
}
/** The name stands in the requests of apps. */
export const routeNameProblem = (name: string, others: string[]) => (!name ? 'Enter a name.' : !/^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/.test(name) ? 'Use letters, digits, dots, hyphens and underscores, and start and end with a letter or digit.' : others.includes(name) ? 'Another route of this gateway has this name.' : null);

/* ---------- The picture ---------- */

export const NODE = { width: 208, height: 58, small: 34, smallWidth: 104 };
const GAP = { x: 22, y: 52 };
const THIN = 26;

export interface Node { step: Step; x: number; y: number; width: number; height: number }
export interface Edge { from: string; to: string; output: string; label: string; path: string; at: { x: number; y: number } }
export interface Picture { nodes: Node[]; edges: Edge[]; width: number; height: number }

interface Place { id: string; layer: number; width: number; x: number; before: string[]; after: string[] }

/** Places the steps in rows from top to bottom, so that every way leads down and passes beside the steps it skips. */
export function draw(steps: Step[]): Picture {
  if (!steps.length) return { nodes: [], edges: [], width: 0, height: 0 };
  const byId = new Map(steps.map((s) => [s.id, s])), used = reachable(steps);
  // The longest way decides the row. A way back up, which is a mistake, is left out here and drawn all the same.
  const order: string[] = [], state = new Map<string, 'open' | 'done'>(), back = new Set<string>();
  const visit = (id: string) => {
    state.set(id, 'open');
    for (const [name, to] of [...outputsOf(byId.get(id)!)].reverse()) {
      if (!byId.has(to) || state.get(to) === 'open') back.add(`${id} ${name}`);
      else if (!state.has(to)) visit(to);
    }
    state.set(id, 'done');
    order.unshift(id);
  };
  for (const s of [...steps.filter((x) => !used.has(x.id)), ...steps.filter((x) => used.has(x.id))].sort((a, b) => Number(b.type === 'start') - Number(a.type === 'start'))) if (!state.has(s.id)) visit(s.id);
  const layer = new Map(order.map((id) => [id, 0]));
  for (const id of order) for (const [name, to] of outputsOf(byId.get(id)!)) if (!back.has(`${id} ${name}`)) layer.set(to, Math.max(layer.get(to)!, layer.get(id)! + 1));
  // The ends stand in the last row.
  const last = Math.max(0, ...layer.values());
  for (const s of steps) if (s.type === 'end' && [...layer.keys()].length > 1) layer.set(s.id, last);

  const places = new Map<string, Place>();
  const place = (id: string, at: number, width: number) => { const p: Place = { id, layer: at, width, x: 0, before: [], after: [] }; places.set(id, p); return p; };
  const widthOf = (s: Step) => (s.type === 'start' || s.type === 'end' ? NODE.smallWidth : NODE.width);
  for (const id of order) place(id, layer.get(id)!, widthOf(byId.get(id)!));
  const link = (a: string, b: string) => { places.get(a)!.after.push(b); places.get(b)!.before.push(a); };
  const ways: { from: string; to: string; output: string; label: string; index: number; many: number; through: string[] }[] = [];
  for (const id of order) {
    const step = byId.get(id)!, outputs = outputsOf(step).filter(([, to]) => byId.has(to));
    outputs.forEach(([output, to], index) => {
      const through: string[] = [], from = layer.get(id)!, until = layer.get(to)!;
      if (until > from) {
        let before = id;
        for (let l = from + 1; l < until; l++) { const thin = `${id}\n${output}\n${l}`; place(thin, l, THIN); link(before, thin); through.push(thin); before = thin; }
        link(before, to);
      }
      ways.push({ from: id, to, output, label: outputName(step.type, output), index, many: outputs.length, through });
    });
  }
  const rows: Place[][] = Array.from({ length: last + 1 }, () => []);
  for (const p of places.values()) rows[p.layer].push(p);
  // Steps come below what leads to them, which leaves few crossings.
  const mean = (ids: string[], of: (p: Place) => number) => ids.reduce((n, id) => n + of(places.get(id)!), 0) / ids.length;
  const sort = (row: Place[], side: 'before' | 'after') => {
    const at = new Map(rows.flat().map((p) => [p.id, rows[p.layer].indexOf(p)])), key = new Map(row.map((p, i) => [p, p[side].length ? mean(p[side], (q) => { const n = side === 'before' ? q.after.indexOf(p.id) / Math.max(1, q.after.length) : 0; return at.get(q.id)! + n; }) : i]));
    row.sort((a, b) => key.get(a)! - key.get(b)!);
  };
  for (let round = 0; round < 3; round++) {
    for (let l = 1; l < rows.length; l++) sort(rows[l], 'before');
    if (round < 2) for (let l = rows.length - 2; l >= 0; l--) sort(rows[l], 'after');
  }
  /** Moves the places of a row to where they want to be, as far as there is room. */
  const settle = (row: Place[], want: (p: Place) => number) => {
    const wanted = row.map(want), min = (i: number) => (row[i - 1].width + row[i].width) / 2 + GAP.x;
    const right = [...wanted], left = [...wanted];
    for (let i = 1; i < row.length; i++) right[i] = Math.max(right[i], right[i - 1] + min(i));
    for (let i = row.length - 2; i >= 0; i--) left[i] = Math.min(left[i], left[i + 1] - min(i + 1));
    row.forEach((p, i) => { p.x = (right[i] + left[i]) / 2; });
    for (let i = 1; i < row.length; i++) row[i].x = Math.max(row[i].x, row[i - 1].x + min(i));
  };
  for (const row of rows) { let x = 0; for (const p of row) { p.x = x + p.width / 2; x += p.width + GAP.x; } }
  for (let round = 0; round < 4; round++) {
    for (let l = 1; l < rows.length; l++) settle(rows[l], (p) => (p.before.length ? mean(p.before, (q) => q.x) : p.x));
    for (let l = rows.length - 2; l >= 0; l--) settle(rows[l], (p) => (p.after.length ? mean(p.after, (q) => q.x) : p.x));
  }
  const leftmost = Math.min(...[...places.values()].map((p) => p.x - p.width / 2)), pad = 6;
  for (const p of places.values()) p.x = Math.round(p.x - leftmost + pad);
  const isSmall = (id: string) => ['start', 'end'].includes(byId.get(id)?.type ?? '');
  const tall = rows.map((row) => (row.every((p) => !byId.has(p.id) || isSmall(p.id)) ? NODE.small : NODE.height)), top = tall.map((_, i) => pad + tall.slice(0, i).reduce((n, h) => n + h + GAP.y, 0));
  const heightOf = (id: string) => (isSmall(id) ? NODE.small : NODE.height);
  const yOf = (p: Place) => top[p.layer] + (tall[p.layer] - heightOf(p.id)) / 2;
  const nodes = steps.map((step): Node => { const p = places.get(step.id)!; return { step, x: p.x - p.width / 2, y: yOf(p), width: p.width, height: heightOf(step.id) }; });
  const edges = ways.map(({ from, to, output, label, index, many, through }): Edge => {
    const a = places.get(from)!, b = places.get(to)!, room = a.width - 36, x0 = Math.round(a.x + (many > 1 ? -room / 2 + (room * (index + 0.5)) / many : 0)), y0 = yOf(a) + heightOf(from);
    const points = [...through.map((id) => { const p = places.get(id)!; return { x: p.x, top: top[p.layer], bottom: top[p.layer] + tall[p.layer] }; }), { x: b.x, top: yOf(b), bottom: yOf(b) }];
    let path = `M${x0},${y0}`, x = x0, y = y0;
    for (const p of points) {
      const half = Math.max(16, Math.abs(p.top - y) / 2);
      path += `C${x},${y + half} ${p.x},${p.top - half} ${p.x},${p.top}`;
      if (p.bottom !== p.top) path += `L${p.x},${p.bottom}`;
      x = p.x; y = p.bottom;
    }
    return { from, to, output, label, path, at: { x: x0, y: y0 + 13 } };
  });
  return { nodes, edges, width: Math.max(...[...places.values()].map((p) => p.x + p.width / 2)) + pad, height: (top.at(-1) ?? 0) + (tall.at(-1) ?? 0) + pad };
}

/** Whether two answers mean the same steps. */
export const sameSteps = (a: Step[], b: Step[]) => JSON.stringify(a) === JSON.stringify(b);
/** The version that was just saved: Cloudflare does not say its ID, so it is the one that was not there before. */
export function newVersion(before: Version[], after: Version[], steps: Step[]): string | null {
  const known = new Set(before.map((v) => v.version_id)), fresh = after.filter((v) => !known.has(v.version_id));
  if (fresh.length === 1) return fresh[0].version_id;
  // Somebody else saved at the same time.
  const own = fresh.filter((v) => { try { return sameSteps(stepsOf(v.data), steps); } catch { return false; } });
  return own.length === 1 ? own[0].version_id : null;
}
/** The list of routes or versions in an answer. One that cannot be read is an error, so that it does not look like an empty list. */
export function listAt<T>(result: unknown, name: string): T[] {
  const box = isObject(result) && isObject(result.data) ? result.data : result;
  if (isObject(box) && name in box) return (box[name] ?? []) as T[];
  if (Array.isArray(result)) return result as T[];
  throw new Error('Cloudflare sent this list in a form that Slopflare cannot read. Use the Cloudflare dashboard for it.');
}
