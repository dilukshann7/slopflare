import { useQueryClient } from '@tanstack/react-query';
import { Check, ChevronRight, CircleStop, Hourglass, Info, LoaderCircle, Moon, Pause, Play, RotateCcw, Send, Trash2, Undo2, X, type LucideIcon } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { SECTIONS } from '../data/resources';
import { useAccount } from '../lib/account';
import { call, enc, get, saveAs, useAction, useApi, type CfError } from '../lib/api';
import { canPause, canStop, eventProblem, isActive, isOver, pretty, RUN_STATUS, spent, startBody, STARTED_BY, STEP_STATE, stepState, type Run, type RunStep, type StepState } from '../lib/compute';
import { ago, bytes, dateTime, num, plural } from '../lib/format';
import { leave } from '../lib/leave';
import { createBody, type Row } from '../lib/resource';
import { go } from '../lib/route';
import { RangePicker, Tile, useRange } from '../ui/figures';
import { ask, Async, Badge, Button, Card, Dialog, Empty, Field, FormError, Page, Tabs } from '../ui/kit';
import { FormDialog, useResource } from '../ui/resource';
import { DetailsDialog } from './compute-forms';
import { LongText } from './compute-parts';
import type { ItemProps } from './registry';
import { WorkflowMetrics } from './workflow-metrics';
import { runsKey, WorkflowRuns } from './workflow-runs';
import { WorkflowDiagram, WorkflowSettings } from './workflow-settings';

const NEEDS = 'Workers Scripts';
const workflows = SECTIONS.workflows[0];
const toList = () => go('workflows', workflows.id);

/** No run can have an ID with a colon, so these are never taken for one. */
type Tab = 'runs' | ':metrics' | ':diagram' | ':settings';
const TABS: [Tab, string][] = [['runs', 'Runs'], [':metrics', 'Metrics'], [':diagram', 'Diagram'], [':settings', 'Settings']];

/** In the address, the name of the workflow is followed by a tab or by the ID of a run. */
export function WorkflowPage({ id: name, tab }: ItemProps) {
  return tab && !tab.startsWith(':') ? <RunPage key={tab} name={name} id={tab} /> : <Workflow name={name} tab={TABS.find(([t]) => t === tab)?.[0] ?? 'runs'} />;
}

/* ---------- One workflow ---------- */

function Workflow({ name, tab }: { name: string; tab: Tab }) {
  const account = useAccount();
  const { query } = useResource(workflows);
  const [dialog, setDialog] = useState<'start' | 'details' | null>(null), [range, setRange] = useRange('workflows');
  const row = query.data?.rows.find((r) => r.name === name);

  const { fields } = workflows.actions![0];
  const start = useAction(async (body: Row) => {
    const res = await call<{ id: string }>({ method: 'POST', path: `/accounts/${account.id}/workflows/${enc(name)}/instances`, body });
    go('workflows', workflows.id, name, res.result!.id);
  }, { success: 'Run started', refresh: [runsKey(account.id, name)], needs: NEEDS, inline: true });

  const count = (...names: string[]) => names.reduce((sum, n) => sum + (row?.instances?.[n] ?? 0), 0);
  const next = row?.schedules?.map((s: Row) => s.next_instance).filter(Boolean).sort()[0];
  return (
    <Page
      title={row ? name : '\u00a0'} back={{ label: workflows.title, onClick: toList }} part={tab === 'runs' ? undefined : TABS.find(([t]) => t === tab)![1]}
      sub={row && <>{row.class_name} in the Worker {row.script_deleted ? <>{row.script_name}, which was deleted</> : <button className="link cx-on-dark" onClick={() => go('workers', row.script_name)}>{row.script_name}</button>}{next && `. The schedule starts it again ${ago(next)}`}</>}
      actions={row && <>{tab === ':metrics' && <RangePicker value={range} onChange={setRange} />}{tab === ':settings' && <Button onClick={() => setDialog('details')}><Info size={14} /> Details</Button>}{!row.script_deleted && <Button kind="primary" onClick={() => setDialog('start')}><Play size={14} /> Start a run</Button>}</>}
    >
      <Tabs value={tab} onChange={(t) => (t === 'runs' ? go('workflows', workflows.id, name) : go('workflows', workflows.id, name, t))} tabs={TABS} />
      <Async query={query} bare needs={NEEDS}>
        {() => !row ? <Card><Empty title="This workflow no longer exists">It may have been deleted since the list was loaded.</Empty></Card> : tab === ':metrics' ? <WorkflowMetrics name={name} range={range} /> : tab === ':diagram' ? <WorkflowDiagram name={name} /> : tab === ':settings' ? <WorkflowSettings row={row} /> : (
          <div className="stack">
            {row.instances && (
              <div className="tiles">
                <Tile label="Running" value={num(count('running', 'rollingBack'))} />
                <Tile label="Waiting" value={num(count('queued', 'waiting', 'waitingForPause', 'paused'))} note="Queued, waiting or paused" />
                <Tile label="Complete" value={num(count('complete'))} />
                <Tile label="Failed" value={num(count('errored'))} />
              </div>
            )}
            <WorkflowRuns name={name} onChanged={query.refetch} />
          </div>
        )}
      </Async>
      {dialog === 'start' && <FormDialog title="Start a run" action="Start" mode="create" fields={fields!} body={(form) => startBody(createBody(fields!, form))} send={(body) => start.mutateAsync(body as Row)} onClose={() => setDialog(null)} />}
      {dialog === 'details' && row && <DetailsDialog title={name} value={row} onClose={() => setDialog(null)} />}
    </Page>
  );
}

/* ---------- One run ---------- */

function RunPage({ name, id }: { name: string; id: string }) {
  const account = useAccount();
  const client = useQueryClient();
  const path = `/accounts/${account.id}/workflows/${enc(name)}/instances/${enc(id)}`;
  const key = ['workflow-run', account.id, name, id];
  const list = runsKey(account.id, name);
  const last = client.getQueryData<Run>(key);
  const quiet = !!last && (last.steps.length > 500 || ['waiting', 'queued'].includes(last.status) || last.steps.at(-1)?.type === 'sleep');
  const query = useApi(key, () => get<Run>(path), { poll: last && isActive(last.status) ? (quiet ? 10_000 : 3000) : undefined });
  const [dialog, setDialog] = useState<{ kind: 'event'; type: string } | { kind: 'stop' } | null>(null);
  const showing = useRef(dialog);
  showing.current = dialog;
  const run = query.data;

  const change = useAction(({ body }: { body: Row; done: string }) => call({ method: 'PATCH', path: `${path}/status`, body }), { success: (v) => v.done, refresh: [key, list], needs: NEEDS, inline: (v) => v.body.status === 'terminate' && showing.current?.kind === 'stop', onDone: (v) => { if (v.body.status === 'terminate') setDialog((now) => (now?.kind === 'stop' ? null : now)); } });
  const remove = useAction(() => call({ method: 'DELETE', path }), { success: 'Run deleted', refresh: [list], needs: NEEDS, onDone: () => leave(['workflows', workflows.id, name, id], 'workflows', workflows.id, name) });
  const failed = run?.steps.filter((s) => stepState(s, run.status) === 'failed').length ?? 0;
  const open = !!run && !isOver(run.status);

  return (
    <Page
      title={<span className="cx-id">{id}</span>} name={id} back={{ label: name, onClick: () => go('workflows', workflows.id, name) }}
      actions={run && (
        <>
          {canPause(run.status) && <Button disabled={change.isPending} onClick={() => change.mutate({ body: { status: 'pause' }, done: 'Pausing the run' })}><Pause size={14} /> Pause</Button>}
          {run.status === 'paused' && <Button disabled={change.isPending} onClick={() => change.mutate({ body: { status: 'resume' }, done: 'Resuming the run' })}><Play size={14} /> Resume</Button>}
          {open && <Button onClick={() => setDialog({ kind: 'event', type: '' })}><Send size={14} /> Send an event</Button>}
          <Button disabled={change.isPending} onClick={async () => {
            if (await ask({ title: 'Restart this run?', body: 'The results of all steps so far are deleted, and the run starts again from its first step. Steps that already sent or changed something do it again.', action: 'Restart run' })) change.mutate({ body: { status: 'restart' }, done: 'Restarting the run' });
          }}><RotateCcw size={14} /> Restart</Button>
          {canStop(run.status) && <Button onClick={() => { change.reset(); setDialog({ kind: 'stop' }); }}><CircleStop size={14} /> Stop</Button>}
          {isOver(run.status) && <Button busy={remove.isPending} onClick={async () => {
            if (await ask({ title: 'Delete this run?', body: 'The run disappears with the results of all of its steps.', action: 'Delete run' })) remove.mutate();
          }}><Trash2 size={14} /> Delete</Button>}
        </>
      )}
    >
      {query.error?.status === 404 ? <Card><Empty title="This run no longer exists" action={<Button onClick={() => go('workflows', workflows.id, name)}>Show all runs</Button>}>Cloudflare deletes finished runs after some days.</Empty></Card> : (
        <Async query={query} bare needs={NEEDS}>
          {(r) => (
            <div className="stack">
              <div className="tiles">
                <Tile label="Status" value={RUN_STATUS[r.status] ?? r.status} note={r.trigger && `Started by: ${STARTED_BY[r.trigger.source] ?? r.trigger.source}${r.trigger.event ? ` (${r.trigger.event.type})` : ''}${r.schedule ? ` (${r.schedule.cron})` : ''}`} />
                <Tile label="Started" value={r.start ? ago(r.start) : 'Not yet'} note={r.start ? dateTime(r.start) : r.queued && `In the queue for ${spent(r.queued, null)}`} />
                <Tile label={r.end ? 'Took' : 'Going for'} value={spent(r.start, r.end) || '–'} note={r.end && `Ended ${dateTime(r.end)}`} />
                <Tile label="Steps" value={num(r.step_count ?? r.steps.length)} note={failed ? `${num(failed)} failed` : undefined} />
              </div>
              {r.error && (
                <Card title={r.status === 'errored' ? 'Why it failed' : 'Last error'} pad>
                  <div className="wk-crash"><b>{r.error.name || 'Error'}</b>{r.error.message && `: ${r.error.message}`}</div>
                </Card>
              )}
              {r.rollback && <div className="note-box"><Undo2 size={16} /><div>{r.rollback.outcome === 'complete' ? 'The finished steps were undone by the rollback code of the Worker.' : `The rollback code of the Worker failed, so some steps may not be undone. ${r.rollback.error?.message ?? ''}`}</div></div>}
              <Steps run={r} path={path} onEvent={(type) => setDialog({ kind: 'event', type })} />
              <div className="grid two cx-pair">
                <Card title="Parameters" pad><Plain value={r.params} label="Parameters" file={`${id}-parameters`} none="This run was started without parameters." /></Card>
                <Card title="Result" pad><Plain value={r.output} label="Result" file={`${id}-result`} none={open ? 'The result appears here when the run is complete.' : 'This run returned nothing.'} /></Card>
              </div>
              {r.versionId && <p className="small faint">Version of the workflow: <span className="mono">{r.versionId}</span></p>}
            </div>
          )}
        </Async>
      )}
      {dialog?.kind === 'event' && <EventDialog path={path} first={dialog.type} refresh={key} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'stop' && <StopDialog busy={change.isPending} error={change.error} onClose={() => setDialog(null)} onStop={(rollback) => change.mutate({ body: { status: 'terminate', ...(rollback ? { rollback } : {}) }, done: rollback ? 'Undoing the finished steps' : 'Run stopped' })} />}
    </Page>
  );
}

function Plain({ value, label, file, none }: { value: unknown; label: string; file: string; none: string }) {
  const text = value && typeof value === 'object' && !Object.keys(value).length ? '' : pretty(value);
  return text ? <LongText text={text} label={label} file={file} /> : <p className="muted">{none}</p>;
}

/* ---------- Steps ---------- */

const ICONS: Record<StepState, LucideIcon> = { done: Check, failed: X, running: LoaderCircle, retrying: LoaderCircle, sleeping: Moon, waiting: Hourglass, stopped: CircleStop, unfinished: CircleStop };
const KINDS: Record<RunStep['type'], string> = { step: 'Step', rollback: 'Undoes a step', sleep: 'Waits for a time', waitForEvent: 'Waits for an event', termination: '' };
const BADGE: Record<StepState, string> = { done: 'complete', failed: 'failed', running: 'running', retrying: 'pending', sleeping: 'pending', waiting: 'pending', stopped: 'terminated', unfinished: 'terminated' };
const PAGE = 100;

function Steps({ run, path, onEvent }: { run: Run; path: string; onEvent: (type: string) => void }) {
  const [newest, setNewest] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const [opened, setOpened] = useState<Record<number, boolean>>({});
  // The place in the run names a step, because new ones are only added at the end.
  const steps = useMemo(() => { const all = run.steps.map((step, i) => ({ step, i })); return newest ? all.reverse() : all; }, [run.steps, newest]);
  return (
    <Card
      title={<><h2>Steps</h2>{steps.length > 0 && <span className="count">{num(steps.length)}</span>}{isActive(run.status) && <span className="small muted">Updates by itself</span>}</>}
      actions={steps.length > 1 && <select aria-label="Order of the steps" value={newest ? 'desc' : 'asc'} onChange={(e) => setNewest(e.target.value === 'desc')}><option value="asc">Oldest first</option><option value="desc">Newest first</option></select>}
    >
      {!steps.length ? <Empty title="No steps yet">{isActive(run.status) ? 'They appear here as soon as the run gets to them.' : 'This run ended before its first step.'}</Empty> : (
        <ol className="cx-steps">
          {steps.slice(0, limit).map(({ step, i }) => {
            const state = stepState(step, run.status);
            const open = opened[i] ?? (state === 'failed' || state === 'waiting' || state === 'retrying');
            return <Step key={i} step={step} state={state} open={open} toggle={() => setOpened((old) => ({ ...old, [i]: !open }))} path={path} onEvent={onEvent} />;
          })}
        </ol>
      )}
      {steps.length > limit && <div className="table-foot"><span>Showing {num(limit)} of {num(steps.length)} steps.</span><Button onClick={() => setLimit(limit + PAGE)}>Show more</Button></div>}
    </Card>
  );
}

function Step({ step, state, open, toggle, path, onEvent }: { step: RunStep; state: StepState; open: boolean; toggle: () => void; path: string; onEvent: (type: string) => void }) {
  const Icon = ICONS[state];
  const spin = state === 'running' || state === 'retrying';
  if (step.type === 'termination') return <li className="cx-step" data-state={state}><span className="cx-dot"><Icon size={13} /></span><div className="cx-step-head"><b>The run was stopped</b><span className="small muted">{step.trigger?.source && `By: ${STARTED_BY[step.trigger.source] ?? step.trigger.source}`}</span></div></li>;
  const attempts = step.attempts ?? [];
  const error = step.error ?? (state === 'failed' || state === 'retrying' ? attempts.findLast((a) => a.error)?.error : null);
  const { retries, timeout } = step.config ?? {};
  const time = state === 'sleeping' ? '' : state === 'waiting' ? spent(step.start, null) : spent(step.start, step.end);
  return (
    <li className="cx-step" data-state={state}>
      <span className="cx-dot"><Icon size={13} className={spin ? 'spin' : undefined} /></span>
      <button className="cx-step-head" aria-expanded={open} onClick={toggle}>
        <ChevronRight size={14} />
        <b title={step.name}>{step.name || 'Without a name'}</b>
        <span className="small muted">{KINDS[step.type]}{attempts.length > 1 && `, ${attempts.length} attempts`}</span>
        {state !== 'done' && <Badge status={BADGE[state]} label={STEP_STATE[state]} />}
        <time>{time}</time>
      </button>
      {open && (
        <div className="cx-step-body">
          {state === 'sleeping' && <p>Goes on {ago(step.end)}, at {dateTime(step.end)}.</p>}
          {state === 'waiting' && <div className="row between"><p>Waits for {step.event_type ? <>an event of the type <span className="mono">{step.event_type}</span></> : 'an event'}{step.end ? `, until ${dateTime(step.end)}` : ''}.</p><Button onClick={() => onEvent(step.event_type ?? '')}><Send size={13} /> Send this event</Button></div>}
          {error && <div className="wk-crash"><b>{error.name || 'Error'}</b>{error.message && `: ${error.message}`}</div>}
          {attempts.length > 1 && (
            <div className="table-wrap"><table>
              <thead><tr><th>Attempt</th><th>Started</th><th>Took</th><th>Outcome</th></tr></thead>
              <tbody>{attempts.map((a, i) => <tr key={i}><td>{i + 1}</td><td title={dateTime(a.start)}>{new Date(a.start).toLocaleTimeString()}</td><td>{spent(a.start, a.end)}</td><td><div className="cell">{a.success === null ? 'Running' : a.success ? 'Done' : (a.error?.message ?? 'Failed')}</div></td></tr>)}</tbody>
            </table></div>
          )}
          <Result step={step} state={state} path={path} />
          <dl className="kv-list small">
            <dt>Started</dt><dd>{dateTime(step.start)}</dd>
            {step.type !== 'sleep' && state !== 'waiting' && step.end && <><dt>Ended</dt><dd>{dateTime(step.end)}</dd></>}
            {step.type === 'waitForEvent' && state !== 'waiting' && step.event_type && <><dt>Event type</dt><dd className="mono">{step.event_type}</dd></>}
            {retries?.limit !== undefined && <><dt>If it fails</dt><dd>{retries.limit === 0 ? 'It is not tried again' : `Tried again up to ${plural(retries.limit, 'time')}${retries.delay && retries.delay !== '[dynamic]' ? `, first after ${typeof retries.delay === 'number' ? `${num(retries.delay / 1000)} seconds` : retries.delay}` : ''}`}</dd></>}
            {timeout !== undefined && <><dt>Time limit</dt><dd>{typeof timeout === 'number' ? `${num(timeout / 1000)} seconds` : timeout}</dd></>}
          </dl>
        </div>
      )}
    </li>
  );
}

/** What a step returned. The list of steps holds only the beginning of a long result, so the rest is loaded on demand. */
function Result({ step, state, path }: { step: RunStep; state: StepState; path: string }) {
  const [full, setFull] = useState<{ text?: string; size?: number }>();
  const query = { name: step.name!, type: step.type === 'waitForEvent' ? 'waitForEvent' : 'step' };
  const load = useAction(async () => {
    const res = await call<{ output?: unknown }>({ path: `${path}/step`, query });
    setFull(res.result ? { text: pretty(res.result.output) } : { text: res.text, size: res.binary?.bytes });
  }, { needs: NEEDS, inline: true });
  if (step.type === 'sleep' || step.type === 'rollback' || state !== 'done') return null;
  if (step.config?.sensitive === 'output') return <p className="muted">The code of this workflow hides the result of this step.</p>;
  const text = full?.text ?? pretty(step.output);
  const label = `Result of ${step.name}`;
  if (full && full.text === undefined) return <div className="row between"><p>The result is a file{full.size ? ` of ${bytes(full.size)}` : ''}.</p><Button onClick={() => saveAs({ path: `${path}/step`, query }, step.name!.replace(/[^\w.-]+/g, '-'), NEEDS)}>Save the file</Button></div>;
  if (!text && full) return <p className="muted">This step returned nothing.</p>;
  return (
    <>
      {text && <LongText text={text} label={label} file={step.name!} />}
      {!full && <div className="row"><Button busy={load.isPending} onClick={() => load.mutate()}>Load the full result</Button><span className="small muted">Long results are cut in this list.</span></div>}
      <FormError error={load.error} attempt={load.failureCount} />
    </>
  );
}

/* ---------- Dialogs ---------- */

function StopDialog({ busy, error, onClose, onStop }: { busy: boolean; error: Error | null; onClose: () => void; onStop: (rollback: boolean) => void }) {
  const [rollback, setRollback] = useState(false);
  return (
    <Dialog title="Stop this run?" stay={busy} onClose={() => { if (!busy) onClose(); }} onSubmit={() => onStop(rollback)} footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="danger" className="solid" busy={busy}>Stop run</Button></>}>
      <p>The run ends now and cannot be resumed. It can only be restarted from its first step.</p>
      <label className="row"><input type="checkbox" checked={rollback} onChange={(e) => setRollback(e.target.checked)} /> Undo the finished steps first</label>
      <p className="small muted">This runs the rollback code that the Worker has for its steps. Steps without such code stay as they are.</p>
      <FormError error={error} />
    </Dialog>
  );
}

function EventDialog({ path, first, refresh, onClose }: { path: string; first: string; refresh: string[]; onClose: () => void }) {
  const [type, setType] = useState(first);
  const [payload, setPayload] = useState('');
  const [problem, setProblem] = useState<{ text: string; attempt: number }>({ text: '', attempt: 0 });
  const send = useAction(() => call({ method: 'POST', path: `${path}/events/${enc(type)}`, text: payload.trim() || '{}', contentType: 'application/json' }), { success: 'Event sent', refresh: [refresh], needs: NEEDS, inline: true, onDone: onClose });
  const submit = () => {
    const text = eventProblem(type, payload) ?? '';
    setProblem((old) => ({ text, attempt: old.attempt + 1 }));
    if (!text) send.mutate(undefined, { onError: (e) => setProblem((old) => ({ text: (e as CfError).message, attempt: old.attempt + 1 })) });
  };
  return (
    <Dialog title="Send an event" stay={send.isPending} onClose={() => { if (!send.isPending) onClose(); }} onSubmit={submit} footer={<><Button disabled={send.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={send.isPending}>Send event</Button></>}>
      <p className="muted">The step that waits for this type of event gets the data and goes on. If no step waits for it yet, Cloudflare keeps the event until one does.</p>
      <Field label="Type of the event" hint="The same text as in waitForEvent in your code"><input className="mono" value={type} placeholder="approval" spellCheck={false} onChange={(e) => setType(e.target.value.trim())} /></Field>
      <Field label="Data as JSON (optional)"><textarea rows={5} className="mono" value={payload} placeholder={'{ "approved": true }'} spellCheck={false} onChange={(e) => setPayload(e.target.value)} /></Field>
      <FormError error={problem.text} attempt={problem.attempt} />
    </Dialog>
  );
}
