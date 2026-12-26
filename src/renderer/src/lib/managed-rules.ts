/** Rulesets that Cloudflare maintains: which of their rules work how on a domain, and changes to that. */
import type { Row } from './resource.ts';
import type { Rule } from './rules.ts';

export const MANAGED_PHASE = 'http_request_firewall_managed';
export const MAIN = 'efb7b8c949ac4650a09736fc376e9aee', OWASP = '4814384a9e5d4991b9815dcfc25d2f1f';
/** The last OWASP rule. It adds up what the others found, and does something about it. */
export const OWASP_SCORE = '6179ae15870a4bb7b2d480d4843b323c';

export interface ManagedRule {
  id: string;
  description?: string;
  categories?: string[];
  action: string;
  enabled?: boolean;
  score_threshold?: number;
}
interface Change { action?: string; enabled?: boolean; score_threshold?: number }
/** Undefined takes a property back to what Cloudflare chose. */
type Wish = { [K in keyof Change]?: Change[K] | undefined };
interface Overrides extends Change {
  categories?: (Change & { category: string })[];
  rules?: (Change & { id: string })[];
}
const overridesOf = (params?: Row): Overrides => params?.overrides ?? {};

export interface RuleState {
  enabled: boolean;
  action: string;
  /** Who said so, if it is not Cloudflare: this rule itself, one of its tags, or the choice for the whole ruleset. */
  by?: 'rule' | 'tag' | 'all';
  tag?: string;
}
/** How a rule works on a domain. A choice for the rule itself wins over one for a tag, and that over one for all rules. Of several tags, the last one wins. */
export function stateOf(rule: ManagedRule, params?: Row): RuleState {
  const { categories = [], rules = [], ...all } = overridesOf(params), own = rules.find((r) => r.id === rule.id), tags = categories.filter((c) => rule.categories?.includes(c.category));
  const pick = <K extends 'action' | 'enabled'>(name: K) => {
    if (own?.[name] !== undefined) return { value: own[name], by: 'rule' as const };
    const tag = tags.findLast((c) => c[name] !== undefined);
    if (tag) return { value: tag[name], by: 'tag' as const, tag: tag.category };
    return all[name] !== undefined ? { value: all[name], by: 'all' as const } : undefined;
  };
  const enabled = pick('enabled'), action = pick('action'), said = [enabled, action].filter((x) => x !== undefined), from = said.find((x) => x.by === 'rule') ?? said.find((x) => x.by === 'tag') ?? said[0];
  return { enabled: (enabled?.value as boolean | undefined) ?? rule.enabled !== false, action: (action?.value as string | undefined) ?? rule.action, ...(from && { by: from.by, ...('tag' in from ? { tag: from.tag } : {}) }) };
}

/** Puts a change into the choices of a rule that runs a ruleset. Everything else in it stays, and nothing empty is left behind. */
function changed(params: Row, edit: (overrides: Overrides) => void): Row {
  const next = structuredClone(params), overrides: Overrides = next.overrides ?? {};
  edit(overrides);
  for (const list of ['categories', 'rules'] as const) if (!overrides[list]?.length) delete overrides[list];
  if (Object.keys(overrides).length) next.overrides = overrides;
  else delete next.overrides;
  return next;
}
const NAMES = ['action', 'enabled', 'score_threshold'] as const;
function apply(entry: Change, wish: Wish) {
  for (const name of NAMES) if (name in wish) { if (wish[name] === undefined) delete entry[name]; else Object.assign(entry, { [name]: wish[name] }); }
}
/** Changes an entry of a list, adds it, or removes it once it says nothing any more. */
function inList<T extends Change>(list: T[], key: keyof T & string, id: string, wish: Wish, first = false): T[] {
  const old = list.find((e) => e[key] === id), entry = { ...(old ?? { [key]: id }) } as T;
  apply(entry, wish);
  if (Object.keys(entry).length < 2) return list.filter((e) => e !== old);
  return old ? list.map((e) => (e === old ? entry : e)) : first ? [entry, ...list] : [...list, entry];
}
export const changeRule = (params: Row, id: string, wish: Wish) => changed(params, (o) => { o.rules = inList(o.rules ?? [], 'id', id, wish); });
/** A tag that is chosen later wins over the others, so it goes to the end of the list. */
export const changeTag = (params: Row, tag: string, wish: Wish) => changed(params, (o) => { o.categories = inList(o.categories ?? [], 'category', tag, wish); });
export const changeAll = (params: Row, wish: Wish) => changed(params, (o) => apply(o, wish));

/** Choices of their own for rules, tags and the whole ruleset, in words. */
export function changesOf(params?: Row): string {
  const { categories = [], rules = [], action, enabled } = overridesOf(params), count = (n: number, one: string, many: string) => (n ? `${n} ${n === 1 ? one : many}` : '');
  return [action !== undefined && 'one action for all', enabled !== undefined && (enabled ? 'all rules on' : 'all rules off'), count(rules.length, 'rule changed', 'rules changed'), count(categories.length, 'tag changed', 'tags changed')].filter(Boolean).join(', ');
}

/** Tags with the number of their rules, the most used ones first. */
export function tagsOf(rules: ManagedRule[]): [tag: string, count: number][] {
  const counts = new Map<string, number>();
  for (const tag of rules.flatMap((r) => r.categories ?? [])) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

/* ---------- OWASP ---------- */

export const LEVELS = [1, 2, 3, 4], SCORES: [number, string][] = [[60, 'Low, from 60 points'], [40, 'Medium, from 40 points'], [25, 'High, from 25 points']];
const levelTag = (level: number) => `paranoia-level-${level}`;
/** The highest level up to which rules are on. A level counts as on if its tag, the ruleset or Cloudflare turns its rules on. Null if there are no levels. */
export function paranoia(rules: ManagedRule[], params?: Row): number | null {
  const { categories = [], enabled } = overridesOf(params);
  const on = (level: number) => {
    const own = rules.filter((r) => r.categories?.includes(levelTag(level)));
    return own.length ? categories.findLast((c) => c.category === levelTag(level) && c.enabled !== undefined)?.enabled ?? enabled ?? own.some((r) => r.enabled !== false) : undefined;
  };
  if (!LEVELS.some((l) => on(l) !== undefined)) return null;
  return LEVELS.findLast((l) => on(l) === true) ?? 0;
}
/** Turns the tags of higher levels off, as Cloudflare describes it. Lower ones are turned on only if something had turned them off. */
export function setParanoia(params: Row, rules: ManagedRule[], level: number): Row {
  return LEVELS.reduce((now, l) => {
    if (l > level) return changeTag(now, levelTag(l), { enabled: false });
    const next = changeTag(now, levelTag(l), { enabled: undefined }), own = rules.filter((r) => r.categories?.includes(levelTag(l)));
    if (!own.length || (overridesOf(next).enabled ?? own.some((r) => r.enabled !== false))) return next;
    // In front of all others, so that a tag that somebody turned off stays off.
    return changed(next, (o) => { o.categories = inList(o.categories ?? [], 'category', levelTag(l), { enabled: true }, true); });
  }, params);
}
/** The rule that acts on the points, with its threshold. */
export const scoreRule = (rules: ManagedRule[]) => rules.find((r) => r.id === OWASP_SCORE) ?? rules.findLast((r) => r.score_threshold !== undefined);
export const scoreOf = (rule: ManagedRule, params?: Row) => overridesOf(params).rules?.find((r) => r.id === rule.id)?.score_threshold ?? rule.score_threshold;

/* ---------- Exceptions ---------- */

/** Whether an exception stands behind the ruleset that it is about. Then it does nothing for it. */
export function tooLate(rules: Rule[], skip: Rule): boolean {
  const at = rules.indexOf(skip), p = skip.action_parameters ?? {}, runs = (r: Rule) => r.action === 'execute' && (!p.ruleset && p.rulesets ? p.rulesets.includes(r.action_parameters?.id) : !p.ruleset && p.rules ? r.action_parameters?.id in p.rules : true);
  return rules.slice(0, at).some(runs);
}
/** What an exception leaves out, in words. `names` has rulesets and rules by their ID. */
export function skipText(rule: Row, names: Record<string, string>): string {
  const { ruleset, rulesets, rules, phases } = rule.action_parameters ?? {}, name = (id: string) => names[id] ?? id;
  if (ruleset) return 'All managed rules';
  if (rulesets) return (rulesets as string[]).map(name).join(', ');
  if (!rules) return phases?.length ? 'Other protection' : 'Nothing';
  return Object.entries(rules as Record<string, string[]>).map(([set, ids]) => (ids.length === 1 && names[ids[0]] ? names[ids[0]] : `${ids.length} ${ids.length === 1 ? 'rule' : 'rules'} of ${name(set)}`)).join(', ');
}

/** The rules of an exception, one in each line of the form: "ruleset/rule". */
export const ruleLines = (rules: Record<string, string[]> = {}) => Object.entries(rules).flatMap(([set, ids]) => ids.map((id) => `${set}/${id}`));
export function rulesFrom(lines: string[]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [set, id] of lines.map((l) => l.split('/'))) if (set && id) (out[set] ??= []).push(id);
  return out;
}
