import type { Observability } from './worker';

/** What Cloudflare records of a Worker. Traces and issues are off until somebody turns them on. */
export interface Recording {
  logs: boolean;
  /** Also a summary of each run, not only what the code logs. */
  runs: boolean;
  /** Percent of the runs. */
  logShare: number;
  /** Off if the logs only go somewhere else. */
  keepLogs: boolean;
  logTo: string[];
  traces: boolean;
  traceShare: number;
  keepTraces: boolean;
  traceTo: string[];
  issues: boolean;
  hideQuery: boolean;
}

const percent = (rate: number | null | undefined, all: number | null | undefined) => Number(((rate ?? all ?? 1) * 100).toFixed(4));
type Part = { enabled?: boolean; persist?: boolean; destinations?: string[]; head_sampling_rate?: number | null };

export function recordingOf(o?: Observability | null): Recording {
  const { logs, traces, issues } = (o ?? {}) as { logs?: Observability['logs']; traces?: Part | null; issues?: Part | null };
  return {
    logs: logs ? logs.enabled : !!o?.enabled, runs: logs?.invocation_logs ?? true, logShare: percent(logs?.head_sampling_rate, o?.head_sampling_rate), keepLogs: logs?.persist !== false, logTo: logs?.destinations ?? [],
    traces: !!traces?.enabled, traceShare: percent(traces?.head_sampling_rate, o?.head_sampling_rate), keepTraces: traces?.persist !== false, traceTo: traces?.destinations ?? [],
    issues: !!issues?.enabled, hideQuery: o?.redact_query_string === true,
  };
}

/** The whole setting, because Cloudflare replaces it. What the app does not show stays, and what was never set is not sent as long as it makes no difference. */
export function withRecording(o: Observability | null | undefined, r: Recording): Observability {
  const old = recordingOf(o), before = (o ?? {}) as { traces?: Part | null; issues?: Part | null };
  const part = (had: Part | null | undefined, share: number, keep: boolean, to: string[]) => ({
    ...(share !== 100 || typeof had?.head_sampling_rate === 'number' || typeof o?.head_sampling_rate === 'number' ? { head_sampling_rate: Number((share / 100).toFixed(6)) } : {}),
    ...(!keep || had?.persist !== undefined ? { persist: keep } : {}), ...(to.length || had?.destinations ? { destinations: to } : {}),
  });
  const { propagation_policy: policy, ...traces } = (before.traces ?? {}) as Part & { propagation_policy?: string | null };
  const next: Observability = { ...o, enabled: r.logs || r.traces || r.issues, logs: { ...o?.logs, enabled: r.logs, invocation_logs: r.runs, ...part(o?.logs, r.logShare, r.keepLogs, r.logTo) } };
  // Null means that the account cannot use this policy, and Cloudflare refuses it when it is sent.
  if (before.traces || r.traces) next.traces = { ...traces, ...(policy ? { propagation_policy: policy } : {}), enabled: r.traces, ...part(before.traces, r.traceShare, r.keepTraces, r.traceTo) };
  else delete next.traces;
  if (before.issues || r.issues) next.issues = { ...before.issues, enabled: r.issues };
  else delete next.issues;
  if (r.hideQuery || o?.redact_query_string !== undefined) next.redact_query_string = r.hideQuery;
  // The share for everything together would still count besides the ones that somebody just chose.
  if (typeof o?.head_sampling_rate === 'number' && (r.logShare !== old.logShare || r.traceShare !== old.traceShare)) next.head_sampling_rate = 1;
  return next;
}

export const shareProblem = (text: string) => (/^\d{1,3}([.,]\d{1,4})?$/.test(text.trim()) && Number(text.replace(',', '.')) <= 100 ? null : 'Enter a share from 0 to 100%.');

const share = (n: number) => (n === 100 ? '' : ` of ${n}% of the runs`);
const and = (list: string[]) => (list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : list[0] ?? '');
/** In one sentence, such as "Logs of 10% of the runs, traces and issues". */
export function recordingText(r: Recording): string {
  const parts = [r.logs && `logs${share(r.logShare)}`, r.traces && `traces${share(r.traceShare)}`, r.issues && 'issues'].filter((p): p is string => !!p);
  return parts.length ? and(parts).replace(/^./, (c) => c.toUpperCase()) : 'Nothing';
}

/** Whether a change makes Cloudflare record more than before, which can cost money. */
export const recordsMore = (old: Recording, r: Recording) => (r.logs && r.keepLogs && (!(old.logs && old.keepLogs) || r.logShare > old.logShare || (r.runs && !old.runs))) || (r.traces && r.keepTraces && (!(old.traces && old.keepTraces) || r.traceShare > old.traceShare)) || (r.issues && !old.issues);
