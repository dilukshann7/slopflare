/** All rules of a domain in one list, whatever product they belong to. */
import { PHASES } from '../data/phases';
import type { Row } from './resource';
import { inWords, type Rule } from './rules';

export interface RuleLine {
  key: string;
  /** Where it is changed: tab and part. */
  to: [tab: string, part: string];
  kind: string;
  name: string;
  /** In words, or the expression itself. */
  when: string;
  code?: boolean;
  does: string;
  on: boolean;
  /** Its place among the rules of its kind. */
  place: number;
}

const condition = (expression?: string) => { const words = expression ? inWords(expression) : null; return { when: words ?? expression ?? '', code: !words }; };
export const phaseLines = (phase: string, rules: Rule[]): RuleLine[] => {
  const p = PHASES.find((x) => x.phase === phase);
  return p ? rules.map((r, i) => ({ key: `${phase} ${r.id}`, to: [p.where, p.id], kind: p.title, name: r.description || 'Unnamed rule', ...condition(r.expression), does: r.action === 'skip' ? `Skips: ${p.tell(r)}` : p.tell(r), on: r.enabled !== false, place: i + 1 })) : [];
};
export const pageRuleLines = (rules: Row[], tell: (setting: Row) => string): RuleLine[] => rules.map((r, i) => ({ key: `page ${r.id}`, to: ['rules', 'page-rules'], kind: 'Page rules', name: r.targets?.[0]?.constraint?.value ?? r.id, when: 'Address matches', does: (r.actions ?? []).map(tell).join(', '), on: r.status === 'active', place: i + 1 }));
export const routeLines = (routes: Row[]): RuleLine[] => routes.map((r, i) => ({ key: `route ${r.id}`, to: ['rules', 'routes'], kind: 'Worker routes', name: r.pattern, when: 'Address matches', does: r.script ? `Runs the Worker ${r.script}` : 'Skips Workers', on: true, place: i + 1 }));
export const snippetLines = (rules: Row[]): RuleLine[] => rules.map((r, i) => ({ key: `snippet ${r.id ?? i}`, to: ['rules', 'snippets'], kind: 'Snippets', name: r.description || r.snippet_name, ...condition(r.expression), does: `Runs the snippet ${r.snippet_name}`, on: r.enabled !== false, place: i + 1 }));
const STORES: Record<string, string> = { aws_s3: 'Amazon S3', cloudflare_r2: 'Cloudflare R2', gcp_storage: 'Google Cloud Storage', azure_storage: 'Azure Blob Storage', oci_storage: 'Oracle Cloud' };
export const connectorLines = (rules: Row[]): RuleLine[] => rules.map((r, i) => ({ key: `connector ${r.id ?? i}`, to: ['rules', 'cloud-connector'], kind: 'Cloud Connector rules', name: r.description || 'Unnamed rule', ...condition(r.expression), does: `Sends to ${STORES[r.provider] ?? r.provider}${r.parameters?.host ? `, ${r.parameters.host}` : ''}`, on: r.enabled !== false, place: i + 1 }));

export const matching = (lines: RuleLine[], text: string, kind: string) => {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  return lines.filter((l) => (!kind || l.kind === kind) && words.every((w) => `${l.kind} ${l.name} ${l.when} ${l.does}`.toLowerCase().includes(w)));
};
/** Kinds in the order of the list, with the number of their rules. */
export const kindsOf = (lines: RuleLine[]): [kind: string, count: number][] => [...lines.reduce((map, l) => map.set(l.kind, (map.get(l.kind) ?? 0) + 1), new Map<string, number>())];
/** How many rules each part of a tab holds. */
export const countsByPart = (lines: RuleLine[], tab: string): Record<string, number> => lines.filter((l) => l.to[0] === tab).reduce<Record<string, number>>((all, { to: [, part] }) => ({ ...all, [part]: (all[part] ?? 0) + 1 }), {});
