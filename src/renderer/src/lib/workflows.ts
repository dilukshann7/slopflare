/** Rules for the pages of a workflow: its diagram, and how long its runs are kept. */
import { stretch } from './compute-figures';
import { timeText } from './queues';
import { num, plural } from './format';

/* ---------- Versions and what they are kept ---------- */

export interface Retention { error_retention?: number; success_retention?: number }
export interface Version { id: string; class_name: string; created_on: string; language: string; has_dag: boolean; concurrency?: { limit?: number }; limits?: { steps?: number }; default_retention?: Retention }

const DAY = 86_400_000;
/** The longest time that Workers Paid allows. */
const MOST_DAYS = 30;
export const daysText = (ms?: number) => (ms === undefined ? '' : ms % DAY ? stretch(ms) : `${num(ms / DAY)} day${ms === DAY ? '' : 's'}`);

/** Whether some ended runs are deleted earlier than so far. Without a time, workflows from before 10 September 2026 keep them for 30 days, so anything less counts. */
export const keptShorter = (now: Retention | null | undefined, next: Retention) => (['success_retention', 'error_retention'] as const).some((k) => (next[k] ?? 0) < (now?.[k] ?? MOST_DAYS * DAY));

/** The time as Cloudflare takes it, or what is wrong with the entered number of days. */
export function readDays(text: string): number | string {
  const days = Number(text.trim() || NaN);
  return Number.isInteger(days) && days >= 1 && days <= MOST_DAYS ? days * DAY : `Enter a whole number of days from 1 to ${MOST_DAYS}.`;
}

/* ---------- The diagram ---------- */

type Length = number | string;
interface Branch { condition: string | null; nodes: Node[] }
/** What Cloudflare read from the code. Which fields there are depends on the type. */
export interface Node {
  type: string;
  name?: string;
  nodes?: Node[];
  duration?: Length;
  timestamp?: string;
  config?: { retries?: { limit?: number }; timeout?: Length };
  options?: { event_type?: string; timeout?: Length; command?: string | null } | null;
  kind?: string;
  branches?: Branch[];
  discriminant?: string;
  try_block?: { nodes: Node[] } | null;
  catch_block?: { nodes: Node[] } | null;
  finally_block?: { nodes: Node[] } | null;
}
export interface Graph { workflow: { class_name: string; nodes: Node[]; functions: Record<string, { name: string; nodes: Node[] }> } }

export type FlowKind = 'step' | 'sleep' | 'event' | 'command' | 'loop' | 'parallel' | 'try' | 'choice' | 'function' | 'end';
/** One thing that the workflow does, with everything that happens inside of it. */
export interface Flow {
  kind: FlowKind;
  title: string;
  about?: string;
  /** Ways that can be taken, or parts that run at the same time. A part without a name is just what is inside. */
  parts: { label?: string; items: Flow[] }[];
}

const length = (l: Length | undefined) => (typeof l === 'number' ? timeText(l / 1000) : l ?? '');
const TOGETHER: Record<string, string> = { all: 'Goes on when all of them are done', all_settled: 'Goes on when all of them ended, also if some failed', any: 'Goes on as soon as one of them is done', race: 'Goes on as soon as the first of them ended' };
/** A name that is put together while the workflow runs has no text yet. */
const named = (name: string | undefined, other: string) => name?.trim() || other;

/** The nodes as something that can be drawn. Functions stand where they are called, but never inside of themselves. */
export function flowOf(nodes: Node[] = [], functions: Graph['workflow']['functions'] = {}, inside: string[] = []): Flow[] {
  const deeper = (list?: Node[]) => flowOf(list, functions, inside);
  return nodes.flatMap((n): Flow | Flow[] => {
    switch (n.type) {
      case 'step_do': {
        const tries = n.config?.retries?.limit, limit = length(n.config?.timeout);
        return { kind: 'step', title: named(n.name, 'Step'), about: [tries !== undefined && (tries ? `Tried again up to ${plural(tries, 'time')}` : 'Not tried again'), limit && `at most ${limit}`].filter(Boolean).join(', '), parts: n.nodes?.length ? [{ items: deeper(n.nodes) }] : [] };
      }
      case 'step_sleep': return { kind: 'sleep', title: named(n.name, 'Pause'), about: `Waits for ${length(n.duration)}`, parts: [] };
      case 'step_sleep_until': return { kind: 'sleep', title: named(n.name, 'Pause'), about: `Waits until ${n.timestamp}`, parts: [] };
      case 'step_wait_for_event': return { kind: 'event', title: named(n.name, 'Event'), about: [`Waits for ${n.options?.event_type ? `the event ${n.options.event_type}` : 'an event'}`, n.options?.timeout && `at most ${length(n.options.timeout)}`].filter(Boolean).join(', '), parts: [] };
      case 'step_runner': return { kind: 'command', title: named(n.name, 'Command'), about: n.options?.command ?? 'Runs a command in a container', parts: [] };
      case 'step_dynamic': return { kind: 'function', title: named(n.name, 'Other workflow'), about: 'Runs another workflow. Its steps are known only while it runs', parts: [] };
      case 'loop': return { kind: 'loop', title: 'Repeats', parts: [{ items: deeper(n.nodes) }] };
      case 'parallel': return { kind: 'parallel', title: 'At the same time', about: TOGETHER[n.kind ?? ''], parts: (n.nodes ?? []).map((one) => ({ items: deeper([one]) })).filter((p) => p.items.length) };
      case 'try': {
        const parts = ([[undefined, n.try_block], ['If something in it fails', n.catch_block], ['In every case', n.finally_block]] as const).map(([label, block]) => ({ label, items: deeper(block?.nodes) })).filter((p) => p.items.length);
        return parts.length ? { kind: 'try', title: 'Tries this', parts } : [];
      }
      case 'if':
      case 'switch': {
        const parts = (n.branches ?? []).map(({ condition, nodes: way }) => ({ label: condition === null ? 'Otherwise' : n.type === 'switch' ? `Is ${condition}` : `If ${condition}`, items: deeper(way) }));
        return parts.some((p) => p.items.length) ? { kind: 'choice', title: n.type === 'switch' ? `Depends on ${n.discriminant}` : 'Decides', parts } : [];
      }
      case 'function_call': {
        const found = n.name && !inside.includes(n.name) ? functions[n.name] : undefined, items = found ? flowOf(found.nodes, functions, [...inside, n.name!]) : [];
        return items.length ? { kind: 'function', title: n.name!, about: 'A function of the code', parts: [{ items }] } : [];
      }
      case 'break': return { kind: 'end', title: n.kind === 'return' ? 'Ends here' : 'Leaves the loop', parts: [] };
      // The start, blocks and everything new only hold other nodes.
      default: return deeper(n.nodes);
    }
  });
}
export const stepsIn = (flow: Flow[]): number => flow.reduce((n, f) => n + (['step', 'sleep', 'event', 'command'].includes(f.kind) ? 1 : 0) + f.parts.reduce((m, p) => m + stepsIn(p.items), 0), 0);
