import { describe, expect, it } from 'vitest';
import { recordingOf, recordingText, recordsMore, shareProblem, withRecording } from '../../src/renderer/src/lib/recording';
import type { Observability } from '../../src/renderer/src/lib/worker';

const full: Observability = { enabled: true, head_sampling_rate: 0.5, logs: { enabled: true, invocation_logs: false, destinations: ['grafana'], extra: 1 }, traces: { enabled: false, propagation_policy: null }, new_thing: true };

describe('what is recorded', () => {
  it('reads every way of saying it', () => {
    expect(recordingOf(null)).toMatchObject({ logs: false, traces: false, issues: false, logShare: 100, hideQuery: false });
    expect(recordingOf({ enabled: true })).toMatchObject({ logs: true, runs: true, keepLogs: true, traces: false });
    expect(recordingOf(full)).toMatchObject({ logs: true, runs: false, logShare: 50, logTo: ['grafana'], traceShare: 50 });
    expect(recordingOf({ enabled: true, logs: { enabled: true, invocation_logs: true, head_sampling_rate: 0.07 }, issues: { enabled: true } })).toMatchObject({ logShare: 7, issues: true });
  });

  it('sends back what it does not show, and nothing that was never set', () => {
    expect(withRecording(full, recordingOf(full))).toEqual({ ...full, logs: { ...full.logs, head_sampling_rate: 0.5 }, traces: { enabled: false, head_sampling_rate: 0.5 } });
    expect(withRecording(null, { ...recordingOf(null), issues: true })).toEqual({ enabled: true, logs: { enabled: false, invocation_logs: true }, issues: { enabled: true } });
    expect(withRecording({ enabled: true }, { ...recordingOf({ enabled: true }), logs: false })).toEqual({ enabled: false, logs: { enabled: false, invocation_logs: true } });
    expect(withRecording(full, recordingOf(full)).traces).not.toHaveProperty('propagation_policy');
    expect(withRecording({ enabled: true, traces: { enabled: true, propagation_policy: 'accept' } }, { ...recordingOf(null), traces: true }).traces).toEqual({ enabled: true, propagation_policy: 'accept' });
  });

  it('writes shares, places and hidden query strings', () => {
    const next = withRecording(full, { ...recordingOf(full), logShare: 10, traces: true, traceShare: 2.5, keepTraces: false, traceTo: ['honeycomb'], hideQuery: true });
    expect(next).toMatchObject({ head_sampling_rate: 1, logs: { head_sampling_rate: 0.1, extra: 1 }, traces: { enabled: true, head_sampling_rate: 0.025, persist: false, destinations: ['honeycomb'] }, redact_query_string: true, new_thing: true });
    expect(withRecording({ enabled: true, redact_query_string: true }, { ...recordingOf(null), logs: true })).toMatchObject({ redact_query_string: false });
  });

  it('puts it into one sentence, and knows when it becomes more', () => {
    const off = recordingOf(null), logs = { ...off, logs: true };
    expect([recordingText(off), recordingText(logs), recordingText({ ...logs, logShare: 10, traces: true, issues: true })]).toEqual(['Nothing', 'Logs', 'Logs of 10% of the runs, traces and issues']);
    expect([recordsMore(off, logs), recordsMore(logs, off), recordsMore({ ...logs, logShare: 10 }, logs), recordsMore(off, { ...off, issues: true }), recordsMore(off, { ...off, traces: true, keepTraces: false }), recordsMore(logs, { ...logs, hideQuery: true })]).toEqual([true, false, true, true, false, false]);
  });

  it('takes shares with a decimal point or a comma', () => {
    for (const ok of ['0', '5', '0.01', '2,5', '100']) expect(shareProblem(ok)).toBeNull();
    for (const bad of ['', '-1', '101', '1e1', 'all', '1.00001']) expect(shareProblem(bad)).toContain('0 to 100');
  });
});
