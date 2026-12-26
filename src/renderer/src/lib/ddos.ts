/** The protection against floods of requests, which is always on. A domain can only make it act differently, or later. */
import type { Row } from './resource';
import { everything, type Rule } from './rules';

export const DDOS_PHASE = 'ddos_l7';
export interface DdosRule { id: string; description?: string; categories?: string[]; action?: string; enabled?: boolean }
interface Wish { action?: string; sensitivity_level?: string }

/** Cloudflare calls the highest level "default". */
export const SENSITIVITY: [id: string, name: string, about: string][] = [
  ['default', 'High', 'Acts early. This is what Cloudflare advises.'], ['medium', 'Medium', 'Acts later. For sites that sometimes get very many visitors at once.'], ['low', 'Low', 'Acts only on large attacks.'], ['eoff', 'Nearly off', 'Acts only on attacks that are a danger for Cloudflare itself. Your server has to take everything else.'],
];
export const ACTIONS: [id: string, name: string][] = [['', 'As Cloudflare decides'], ['managed_challenge', 'Managed challenge'], ['challenge', 'Interactive challenge'], ['block', 'Block']];
export const levelName = (id = 'default') => SENSITIVITY.find(([s]) => s === id)?.[1] ?? id;

/** The rule that counts for all requests. Enterprise domains can have more, for some requests only. */
export const mainRule = (rules: Rule[] | undefined) => (rules ?? []).find((r) => r.action === 'execute' && everything(r.expression));
const overridesOf = (rule?: Rule): Row => rule?.action_parameters?.overrides ?? {};
export const wholeOf = (rule?: Rule): Wish => (rule?.enabled === false ? {} : { action: overridesOf(rule).action, sensitivity_level: overridesOf(rule).sensitivity_level });
/** What was chosen for one rule, if anything. */
export const singleOf = (id: string, rule?: Rule): Wish | undefined => (rule?.enabled === false ? undefined : (overridesOf(rule).rules as (Wish & { id: string })[] | undefined)?.find((r) => r.id === id));

const clean = (wish: Wish): Row => Object.fromEntries(Object.entries(wish).filter(([k, v]) => v && !(k === 'sensitivity_level' && v === 'default')));
/**
 * What the ruleset is run with after a change, for everything or for one rule. Choices that say what Cloudflare does
 * anyway are left out, and everything else stays. Null if nothing is left, so that the rule can go.
 */
export function withChoice(params: Row | undefined, set: string, wish: Wish, id?: string): Row | null {
  const { overrides = {}, ...rest } = structuredClone(params ?? { id: set }) as Row, { action: _, sensitivity_level: __, rules = [], ...others } = overrides as Row & { rules?: (Wish & { id: string })[] };
  // For one rule, the highest level is a choice too, because another one can count for all.
  const own = Object.fromEntries(Object.entries(wish).filter(([, v]) => v)), list = id ? [...rules.filter((r) => r.id !== id), ...(Object.keys(own).length ? [{ ...rules.find((r) => r.id === id), id, action: undefined, sensitivity_level: undefined, ...own }] : [])] : rules;
  const next: Row = { ...others, ...(id ? clean({ action: overrides.action, sensitivity_level: overrides.sensitivity_level }) : clean(wish)), ...(list.length && { rules: list.map((r) => Object.fromEntries(Object.entries(r).filter(([, v]) => v !== undefined))) }) };
  return Object.keys(next).length ? { ...rest, overrides: next } : null;
}
