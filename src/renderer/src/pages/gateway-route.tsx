import { Braces, ChevronLeft, Pencil, Plus, Trash2, Undo2, X } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { useAccount } from '../lib/account';
import { call, CfError, enc, explain, get, useAction, useApi } from '../lib/api';
import { patch, useOpened } from '../lib/careful';
import { ago, dateTime, num } from '../lib/format';
import { lasting, PROVIDERS, type Gateway } from '../lib/gateway';
import { join, nameOfProvider, STANDARD } from '../lib/gateway-rules';
import {
  CONDITION_OPS, conditionText, connect, describe, differences, draw, fromCondition, insert, isLive, KINDS, leadsTo, modelsOf, newVersion, outputName, outputsOf, problemsOf, removeStep, routeNameProblem, sameSteps, setProperties, setShares, splitModel, stepNames, stepsOf, toCondition, unused,
  type Condition, type Kind, type Problem, type Route, type Step, type ValueKind, type Version,
} from '../lib/gateway-routes';
import { leave, useLeaveGuard } from '../lib/leave';
import type { Row } from '../lib/resource';
import { go } from '../lib/route';
import { ask, Async, Badge, Button, Card, CopyButton, Empty, Field, FormError, IconButton } from '../ui/kit';
import { toast } from '../ui/toast';
import { NEEDS } from './gateway-data';
import { useKeys } from './gateway-keys';
import { Effects, listAll, liveSteps, NeedsToken, SaveDialog, useCustomProviders, useModels, useRoutes } from './gateway-parts';

const read = (v: Version): Step[] | string => { try { return stepsOf(v.data); } catch (e) { return (e as Error).message; } };

/** One dynamic route: what it does now, its versions, and a new one in the making. */
export function GatewayRoute({ gateway: g, id }: { gateway: Gateway; id: string }) {
  const account = useAccount(), client = useQueryClient(), all = useRoutes(g.id), keys = useKeys(g.id).query.data, custom = useCustomProviders();
  const path = `${all.path}/${enc(id)}`, key = ['ai-gateway-route', account.id, g.id, id], versionsKey = [...key, 'versions'];
  const query = useApi(key, () => get<Route>(path)), versions = useApi(versionsKey, () => listAll<Version>(`${path}/versions`, 'versions'));
  const [shown, setShown] = useState<string | null>(null);
  const [editing, setEditing] = useState<Step[] | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);
  const refresh = () => Promise.all([key, all.key].map((queryKey) => client.invalidateQueries({ queryKey })));
  const back = () => go('ai-gateway', 'ai-gateway', g.id, 'routing');
  const deploy = useAction(({ version }: { version: Version }) => call({ method: 'POST', path: `${path}/deployments`, body: { version_id: version.version_id } }), { success: 'This version is live now', refresh: [key, all.key], needs: NEEDS, onDone: () => setShown(null) });
  const remove = useAction(() => call({ method: 'DELETE', path }), { success: 'Route deleted', refresh: [all.key], needs: NEEDS, onDone: () => leave(['ai-gateway', 'ai-gateway', g.id, 'routing', id], 'ai-gateway', 'ai-gateway', g.id, 'routing') });
  const gone = query.error instanceof CfError && query.error.status === 404;
  if (gone) return <Card><Empty title="This route no longer exists" action={<Button onClick={back}>Show all routes</Button>}>It may have been deleted elsewhere.</Empty></Card>;
  return (
    <Async query={query} bare needs={NEEDS} rows={8}>
      {(route) => {
        const live = liveSteps(route), list = versions.data ?? [], version = shown ? list.find((v) => v.version_id === shown) : undefined, steps = version ? read(version) : live;
        const name = `dynamic/${route.name}`, isOther = !!version && !isLive(version, route);
        const providers = typeof steps === 'string' ? [] : [...new Set(modelsOf(steps).map((m) => m.provider))].filter((p) => p && p !== 'workers-ai'), without = keys ? providers.filter((p) => !keys.some((k) => k.provider_slug === p && k.alias === STANDARD)) : [];
        const putLive = async (v: Version, next: Step[]) => {
          const problems = problemsOf(next), changes = differences(live, next, (p) => nameOfProvider(p, custom));
          if (await ask({ title: `Put the version from ${dateTime(v.created_at)} live?`, body: <Effects lines={changes.length ? changes : ['It does the same as the one that is live.']}><p>Apps that ask for <span className="mono">{name}</span> use it from their next request on. The version that is live now stays in the list, so you can go back.</p>{problems.length > 0 && <p className="gw-warn">It may not work: {problems.map((p) => p.text).join(' ')}</p>}</Effects>, action: 'Put live', safe: !problems.length })) deploy.mutate({ version: v });
        };
        const askRemove = async () => { if (await ask({ title: `Delete the route ${route.name}?`, body: <>Apps that ask for <span className="mono">{name}</span> fail at once. All of its versions are deleted, and that cannot be undone.</>, action: 'Delete route', typeToConfirm: route.name })) remove.mutate(); };
        if (editing) return <Editor gateway={g} route={route} path={path} start={editing} versions={list} onDone={async (saved) => { setEditing(null); setChosen(null); setShown(saved); await refresh(); }} onClose={() => { setEditing(null); setChosen(null); }} />;
        return (
          <div className="stack">
            <div className="row wrap between gw-line">
              <div className="row gw-tools"><IconButton label="All routes" onClick={back}><ChevronLeft size={16} /></IconButton><h2>{route.name}</h2></div>
              <div className="row wrap gw-tools"><Button onClick={() => setRenaming(true)}>Rename</Button><Button kind="danger" busy={remove.isPending} onClick={askRemove}>Delete</Button><Button kind="primary" disabled={typeof steps === 'string'} onClick={() => { setChosen(null); setEditing(steps as Step[]); }}><Pencil size={13} /> Edit</Button></div>
            </div>
            {!g.authentication && <NeedsToken gateway={g.id} />}
            <Card title={<><h2>What it does</h2>{isOther ? <Badge status="pending" label={`Version from ${dateTime(version.created_at)}, not live`} /> : <Badge status="on" label="Live" />}</>} actions={isOther && <><Button onClick={() => setShown(null)}>Show the live one</Button>{typeof steps !== 'string' && <Button kind="primary" busy={deploy.isPending} disabled={version.is_valid === false} onClick={() => putLive(version, steps)}>Put live</Button>}</>}>
              <div className="gw-lead row wrap"><span className="muted small">Apps ask for the model</span><span className="mono">{name}</span><CopyButton text={name} label={`Copy ${name}`} /><span className="muted small">with chats in the format of OpenAI, and the header <span className="mono">cf-aig-gateway-id: {g.id}</span></span></div>
              {typeof steps === 'string' ? <Empty title="This version cannot be read">{steps}</Empty> : <Flow steps={steps} chosen={chosen} onChoose={(next) => setChosen(next === chosen ? null : next)} />}
              {without.length > 0 && <p className={`gw-foot small ${g.byok_only ? 'gw-warn' : 'muted'}`}>{join(without.map((p) => nameOfProvider(p, custom)))} {without.length === 1 ? 'has' : 'have'} no standard key in this gateway. {g.byok_only ? 'It only allows your own keys, so these steps fail.' : 'The credits of your account pay for these steps, where Cloudflare sells the model.'} <button type="button" className="link go" onClick={() => go('ai-gateway', 'ai-gateway', g.id, 'keys')}>Provider keys</button></p>}
            </Card>
            <Card title={<><h2>Versions</h2>{list.length > 0 && <span className="count">{num(list.length)}</span>}</>}>
              <Async query={versions} needs={NEEDS} rows={3}>
                {(rows) => !rows.length ? <Empty title="No version is listed" /> : (
                  <div className="table-wrap">
                    <table>
                      <thead><tr><th>Saved</th><th>State</th><th>Models</th><th /></tr></thead>
                      <tbody>
                        {[...rows].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at)).map((v) => {
                          const now = isLive(v, route), content = read(v), when = dateTime(v.created_at), models = typeof content === 'string' ? '' : modelsOf(content).map((m) => m.model).join(', ');
                          return (
                            <tr key={v.version_id} className={v.version_id === shown || (now && !isOther) ? 'gw-shown' : ''}>
                              <td><button type="button" className="link" onClick={() => { setChosen(null); setShown(now ? null : v.version_id); }}>{when}</button> <span className="muted small">{ago(v.created_at)}</span></td>
                              <td>{now ? <Badge status="on" label="Live" /> : v.is_valid === false ? <Badge status="error" label="Not valid" /> : <span className="muted">Saved</span>}</td>
                              <td><div className="cell gw-model" title={models}>{models || 'Cannot be read'}</div></td>
                              <td className="end">{!now && typeof content !== 'string' && <Button disabled={deploy.isPending || v.is_valid === false} aria-label={`Put the version from ${when} live`} title={v.is_valid === false ? 'Cloudflare says that this version is not valid' : undefined} onClick={() => putLive(v, content)}>Put live</Button>}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </Async>
            </Card>
            {renaming && <Rename route={route} path={path} names={(all.query.data ?? []).filter((r) => r.id !== id).map((r) => r.name)} onDone={refresh} onClose={() => setRenaming(false)} />}
          </div>
        );
      }}
    </Async>
  );
}

function Rename({ route: given, path, names, onDone, onClose }: { route: Route; path: string; names: string[]; onDone: () => unknown; onClose: () => void }) {
  const route = useOpened(given), [name, setName] = useState(route.name);
  const submit = async () => {
    const next = name.trim().replace(/^dynamic\//, ''), problem = routeNameProblem(next, names);
    if (next === route.name) return toast.ok('Nothing was changed');
    if (problem) throw new Error(problem);
    await patch(path, route, { name: next }, 'route');
    toast.ok(`The route is called ${next} now`);
    void onDone();
  };
  return (
    <SaveDialog title={`Rename ${route.name}`} action="Rename" onSave={submit} onClose={onClose}>
      <p>Apps that ask for <span className="mono">dynamic/{route.name}</span> fail as soon as you rename it, until they ask for the new name.</p>
      <Field label="New name"><input value={name} spellCheck={false} onChange={(e) => setName(e.target.value)} /></Field>
    </SaveDialog>
  );
}

/* ---------- The picture ---------- */

function Flow({ steps, chosen, onChoose, problems = [] }: { steps: Step[]; chosen: string | null; onChoose: (id: string) => void; problems?: Problem[] }) {
  const { nodes, edges, width, height } = useMemo(() => draw(steps), [steps]), names = useMemo(() => stepNames(steps), [steps]), arrow = useId(), custom = useCustomProviders();
  const bad = new Set(problems.map((p) => p.step));
  return (
    <div className="gw-flow">
      <div style={{ width, height }}>
        <svg width={width} height={height} aria-hidden="true">
          <defs><marker id={arrow} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0.8 7 4 0 7.2z" /></marker></defs>
          {edges.map((e) => <path key={`${e.from} ${e.output}`} d={e.path} markerEnd={`url(#${arrow})`} className={chosen && (e.from === chosen || e.to === chosen) ? 'on' : ''} />)}
        </svg>
        {edges.map((e) => e.label && <span key={`${e.from} ${e.output}`} className="gw-way" aria-hidden="true" style={{ left: e.at.x, top: e.at.y }}>{e.label}</span>)}
        {nodes.map(({ step, x, y, width: w, height: h }) => {
          const { title, detail } = describe(step, (p) => nameOfProvider(p, custom)), ways = outputsOf(step).map(([output, to]) => `${outputName(step.type, output) || 'Then'}: ${names.get(to) ?? 'a step that does not exist'}`);
          return (
            <button key={step.id} type="button" className={`gw-step ${step.type} ${bad.has(step.id) ? 'bad' : ''}`} aria-pressed={chosen === step.id} aria-label={[title, detail, ...ways].filter(Boolean).join('. ')} title={detail ? `${title}\n${detail}` : undefined} style={{ left: x, top: y, width: w, height: h }} onClick={() => onChoose(step.id)}>
              <b>{title}</b>{detail && <small>{detail}</small>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ---------- A new version ---------- */

function Editor({ gateway: g, route: given, path, start, versions, onDone, onClose }: { gateway: Gateway; route: Route; path: string; start: Step[]; versions: Version[]; onDone: (version: string | null) => Promise<unknown>; onClose: () => void }) {
  // With the version that was live when this was opened. Another one is not replaced without a look at it.
  const route = useOpened(given), live = liveSteps(route);
  const [steps, setSteps] = useState(start);
  const [past, setPast] = useState<Step[][]>([]);
  const [chosen, setChosen] = useState<string | null>(null);
  /** What a form holds that cannot be a part of the route yet. */
  const [held, setHeld] = useState<string | null>(null);
  const [json, setJson] = useState(false);
  const [busy, setBusy] = useState<'save' | 'live' | null>(null);
  const [error, setError] = useState(''), custom = useCustomProviders();
  const [attempt, setAttempt] = useState(0);
  // Forms with a text of their own start again after something else has changed the route.
  const [round, setRound] = useState(0);
  const last = useRef<string | null>(null);
  const changed = !sameSteps(steps, start) || !!held;
  const left = useLeaveGuard(() => changed, { title: 'Leave without saving?', body: `Your changes to ${route.name} are not saved as a version.`, action: 'Discard changes' });
  /** Typing in one field counts as one change, so that Undo takes back all of it. */
  const change = (next: Step[], field?: string) => {
    if (!field || field !== last.current) setPast((p) => [...p.slice(-99), steps]);
    last.current = field ?? null;
    setError('');
    setSteps(next);
  };
  const undo = () => { const old = past.at(-1); if (!old) return; last.current = null; setPast(past.slice(0, -1)); setSteps(old); setHeld(null); setRound((n) => n + 1); if (chosen && !old.some((s) => s.id === chosen)) setChosen(null); };
  const found = problemsOf(steps), problems = held && chosen ? [{ step: chosen, text: held }, ...found.filter((p) => p.step !== chosen)] : found, idle = unused(steps), step = steps.find((s) => s.id === chosen);
  const names = stepNames(steps);
  const discard = async () => { if (!changed || (await ask({ title: 'Discard your changes?', body: `Nothing of what you changed in ${route.name} is kept.`, action: 'Discard changes' }))) onClose(); };
  const save = async (andDeploy: boolean) => {
    if (busy) return;
    setAttempt((n) => n + 1);
    if (problems.length) return setError('Solve what is listed above first.');
    setError('');
    if (andDeploy) {
      const changes = differences(live, steps, (p) => nameOfProvider(p, custom));
      if (!(await ask({ title: 'Save and put live?', body: <Effects lines={changes.length ? changes : ['It does the same as the one that is live.']}><p>Apps that ask for <span className="mono">dynamic/{route.name}</span> use it from their next request on. The version that is live now stays in the list, so you can go back.</p></Effects>, action: 'Put live', safe: true }))) return;
    }
    setBusy(andDeploy ? 'live' : 'save');
    try {
      if (andDeploy && route.deployment) {
        const now = await get<Route>(path);
        if (now.deployment?.version_id !== route.deployment.version_id) throw new Error('Somebody put another version live in the meantime. Save yours without putting it live, and compare them first.');
      }
      await call({ method: 'POST', path: `${path}/versions`, body: { elements: steps } });
      left.current = true;
      const after = await listAll<Version>(`${path}/versions`, 'versions').catch(() => []), made = newVersion(versions, after, steps);
      if (!andDeploy) toast.ok('Version saved. It is not live yet');
      else if (!made) toast.error('The version is saved, but it is not live. Choose it in the list of versions and put it live there.');
      else {
        try { await call({ method: 'POST', path: `${path}/deployments`, body: { version_id: made } }); toast.ok('The new version is live'); } catch (e) { toast.error(`The version is saved, but it is not live. ${explain(e, NEEDS)}`); await onDone(made); return; }
      }
      await onDone(andDeploy ? null : made);
    } catch (e) {
      setError(explain(e, NEEDS));
      setBusy(null);
    }
  };
  return (
    <div className="stack">
      <div className="row wrap between gw-line">
        <div><h2>New version of {route.name}</h2><p className="small muted">Nothing changes for your apps until you put it live.</p></div>
        <div className="row wrap gw-tools">
          <IconButton label="Undo" disabled={!past.length || !!busy} onClick={undo}><Undo2 size={16} /></IconButton>
          <IconButton label="Edit as JSON" disabled={!!busy} onClick={() => setJson(true)}><Braces size={16} /></IconButton>
          <Button disabled={!!busy} onClick={discard}>Cancel</Button>
          <Button busy={busy === 'save'} disabled={!!busy || !changed} onClick={() => save(false)}>Save version</Button>
          <Button kind="primary" busy={busy === 'live'} disabled={!!busy || !changed} onClick={() => save(true)}>Save and put live</Button>
        </div>
      </div>
      {(problems.length > 0 || idle.length > 0) && (
        <div className="note-box gw-problems"><ul>
          {problems.map((p, i) => <li key={i}>{p.step && names.has(p.step) && p.step !== chosen ? <button type="button" className="link" onClick={() => { setHeld(null); setChosen(p.step!); }}>{p.text}</button> : p.text}</li>)}
          {idle.length > 0 && <li>No way leads to {join(idle.map((s) => names.get(s.id)!))}, so {idle.length === 1 ? 'it does' : 'they do'} nothing. <button type="button" className="link go" onClick={() => { const gone = new Set(idle.map((s) => s.id)); change(steps.filter((s) => !gone.has(s.id))); if (chosen && gone.has(chosen)) setChosen(null); }}>Remove</button></li>}
        </ul></div>
      )}
      <FormError error={error} attempt={attempt} />
      <div className="gw-editor">
        <Card><Flow steps={steps} chosen={chosen} problems={problems} onChoose={(id) => { setHeld(null); setChosen(id); }} /></Card>
        <aside>
          {step ? (
            <Card title={names.get(step.id)!.split(':')[0]} actions={<IconButton label="Close this step" onClick={() => { setHeld(null); setChosen(null); }}><X size={15} /></IconButton>} pad>
              <StepForm key={`${step.id} ${round}`} gateway={g} step={step} steps={steps} names={names} held={held} onHold={setHeld} change={change} onAdded={(id) => setChosen(id)} onRemoved={() => setChosen(null)} />
            </Card>
          ) : <Card pad><p className="muted">Choose a step to change it, or to put a new one behind it.</p></Card>}
        </aside>
      </div>
      {json && <JsonDialog title={`${route.name} as JSON`} value={steps} check={(text) => { const next = stepsOf(text), wrong = problemsOf(next); if (wrong.length) throw new Error(wrong.map((p) => p.text).join('\n')); return next; }} onSave={(next) => { change(next); setHeld(null); setRound((n) => n + 1); if (chosen && !next.some((s) => s.id === chosen)) setChosen(null); }} onClose={() => setJson(false)} />}
    </div>
  );
}

/** Everything as Cloudflare has it, for what the form cannot show. */
function JsonDialog<T>({ title, value, check, onSave, onClose }: { title: string; value: T; check: (text: string) => T; onSave: (next: T) => void; onClose: () => void }) {
  const [text, setText] = useState(() => JSON.stringify(value, null, 2));
  return (
    <SaveDialog wide title={title} action="Use this" onSave={async () => onSave(check(text))} onClose={onClose}>
      <p className="muted">This is checked first, and nothing is saved at Cloudflare yet.</p>
      <Field label="JSON"><textarea rows={20} value={text} spellCheck={false} onChange={(e) => setText(e.target.value)} /></Field>
    </SaveDialog>
  );
}

interface StepProps { step: Step; set: (change: Row, field: string) => void }

function StepForm({ gateway, step, steps, names, held, onHold, change, onAdded, onRemoved }: { gateway: Gateway; step: Step; steps: Step[]; names: Map<string, string>; held: string | null; onHold: (text: string | null) => void; change: (next: Step[], field?: string) => void; onAdded: (id: string) => void; onRemoved: () => void }) {
  const set = (props: Row, field: string) => change(setProperties(steps, step.id, props), `${step.id} ${field}`);
  const targets = steps.filter((s) => s.type !== 'start' && s.id !== step.id && !leadsTo(steps, s.id, step.id)).map((s): [string, string] => [s.id, names.get(s.id)!]);
  const add = (output: string, kind: Kind) => { const made = insert(steps, step.id, output, kind); change(made.steps); onAdded(made.id); };
  const rest = step.type === 'start' || step.type === 'end' ? null : removeStep(steps, step.id), also = rest?.gone.filter((s) => s.id !== step.id) ?? [];
  const known = ['start', 'end', 'model', 'rate', 'conditional', 'percentage'].includes(step.type);
  const missing = step.type === 'model' && !step.outputs.fallback;
  return (
    <div className="stack gw-form">
      {step.type === 'start' && <p className="muted small">Every request that asks for this route starts here.</p>}
      {step.type === 'end' && <p className="muted small">The app gets the answer of the last model.</p>}
      {!known && <p className="muted small">Slopflare does not know this kind of step. It stays as it is, and you can change it as JSON.</p>}
      {step.type === 'model' && <ModelFields gateway={gateway} step={step} set={set} />}
      {step.type === 'rate' && <RateFields step={step} set={set} />}
      {step.type === 'conditional' && <ConditionFields step={step} set={set} />}
      {step.type === 'percentage' ? <Shares step={step} steps={steps} targets={targets} held={held} onHold={onHold} change={change} add={add} /> : (
        <>
          {outputsOf(step).map(([output, to]) => <Way key={output} label={known ? outputName(step.type, output) || 'Goes on to' : output} to={to} targets={targets} onChange={(next) => change(connect(steps, step.id, output, next))} onAdd={(kind) => add(output, kind)} />)}
          {missing && <Way label="Fails" to="" targets={targets} none="The app gets the error" onChange={(next) => change(connect(steps, step.id, 'fallback', next))} onAdd={(kind) => add('fallback', kind)} />}
        </>
      )}
      {rest && (
        <div className="stack tight gw-out-end">
          <div><Button kind="danger" onClick={() => { onHold(null); change(rest.steps); onRemoved(); }}><Trash2 size={14} /> Remove step</Button></div>
          {also.length > 0 && <p className="small muted">This also takes out {join(also.map((s) => names.get(s.id)!))}, because nothing else leads there.</p>}
        </div>
      )}
    </div>
  );
}

/** Where one outcome of a step leads, and the way to put another step in between. */
function Way({ label, to, targets, none, onChange, onAdd, children }: { label: string; to: string; targets: [string, string][]; none?: string; onChange: (to: string) => void; onAdd: (kind: Kind) => void; children?: ReactNode }) {
  return (
    <div className="gw-out">
      {children}
      <Field label={label}><select value={to} onChange={(e) => onChange(e.target.value)}>{none && <option value="" disabled>{none}</option>}{!none && !targets.some(([id]) => id === to) && <option value={to} disabled>Nowhere</option>}{targets.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></Field>
      <select className="gw-add" aria-label={`Put a new step after “${label}”`} title="Put a new step in between" value="" onChange={(e) => onAdd(e.target.value as Kind)}><option value="" disabled>Add step</option>{KINDS.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>
    </div>
  );
}

/** A number that can be half typed. What is no number leaves the step without one, which is named as a problem. */
function NumberField({ label, value, unit = 1, hint, onChange }: { label: string; value: unknown; /** How many of what Cloudflare counts are one of what is shown. */ unit?: number; hint?: string; onChange: (next: number | string) => void }) {
  const [text, setText] = useState(() => (typeof value === 'number' ? String(value / unit) : String(value ?? '')));
  return <Field label={label} hint={hint}><input inputMode="decimal" value={text} onChange={(e) => { const next = e.target.value; setText(next); onChange(next.trim() && Number.isFinite(Number(next)) ? Number(next) * unit : ''); }} /></Field>;
}

function ModelFields({ gateway, step, set }: StepProps & { gateway: Gateway }) {
  const p = step.properties ?? {}, custom = useCustomProviders(), keys = useKeys(gateway.id).query.data, list = useId();
  const models = useModels().map(splitModel).filter((m) => m.provider === p.provider);
  const choices: [string, string][] = [...custom.map((c): [string, string] => [`custom-${c.slug}`, c.name]), ...PROVIDERS];
  const stored = !keys || p.provider === 'workers-ai' || !p.provider || keys.some((k) => k.provider_slug === p.provider && k.alias === STANDARD);
  return (
    <>
      <Field label="Provider" hint={stored ? undefined : gateway.byok_only ? 'It has no standard key here, so this step fails.' : 'It has no standard key here, so credits pay.'}><select value={p.provider ?? ''} onChange={(e) => set({ provider: e.target.value }, 'provider')}>{!choices.some(([id]) => id === p.provider) && <option value={p.provider ?? ''}>{p.provider || 'Choose one'}</option>}{choices.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></Field>
      <Field label="Model"><input list={list} value={p.model ?? ''} spellCheck={false} onChange={(e) => set({ model: e.target.value }, 'model')} /></Field>
      <datalist id={list}>{models.map((m) => <option key={m.model} value={m.model} />)}</datalist>
      <div className="cols gw-pair">
        <NumberField label="Wait, in seconds" value={p.timeout} unit={1000} onChange={(timeout) => set({ timeout }, 'timeout')} />
        <NumberField label="Tries again" value={p.retries} onChange={(retries) => set({ retries }, 'retries')} />
      </div>
    </>
  );
}

const WINDOWS: [number, string][] = [[60, 'Minute'], [3600, 'Hour'], [86_400, 'Day'], [604_800, 'Week'], [2_592_000, '30 days']];
const KEY_HINT = 'A label that your app sends with each request, in the header cf-aig-metadata.';

function RateFields({ step, set }: StepProps) {
  const p = step.properties ?? {};
  return (
    <>
      <Field label="Counts"><select value={p.limitType ?? ''} onChange={(e) => set({ limitType: e.target.value }, 'limitType')}>{!['count', 'cost'].includes(p.limitType) && <option value={p.limitType ?? ''}>{p.limitType || 'Choose one'}</option>}<option value="count">Requests</option><option value="cost">Cost in US dollars</option></select></Field>
      <div className="cols gw-pair">
        <NumberField label={p.limitType === 'cost' ? 'Up to, in dollars' : 'Up to'} value={p.limit} onChange={(limit) => set({ limit }, 'limit')} />
        <Field label="Per"><select value={String(p.window ?? '')} onChange={(e) => set({ window: Number(e.target.value) }, 'window')}>{!WINDOWS.some(([n]) => n === p.window) && <option value={String(p.window ?? '')}>{typeof p.window === 'number' ? lasting(p.window) : 'Choose one'}</option>}{WINDOWS.map(([n, label]) => <option key={n} value={n}>{label}</option>)}</select></Field>
      </div>
      <Field label="Counted for each" hint={KEY_HINT}><input value={String(p.key ?? '').replace(/^metadata\./, '')} spellCheck={false} placeholder="user_id" onChange={(e) => set({ key: `metadata.${e.target.value.trim()}` }, 'key')} /></Field>
    </>
  );
}

const VALUES: [ValueKind, string][] = [['text', 'Text'], ['number', 'Number'], ['yesno', 'Yes or no']];

function ConditionFields({ step, set }: StepProps) {
  const raw = step.properties?.conditions;
  const [form, setForm] = useState<Condition | null>(() => toCondition(raw) ?? (raw && Object.keys(raw).length ? null : { key: '', op: '$eq', kind: 'text', value: '' }));
  const [json, setJson] = useState(false);
  const put = (part: Partial<Condition>, field: string) => { const next = { ...form!, ...part }; setForm(next); set({ conditions: fromCondition(next) }, field); };
  if (!form) return (
    <>
      <p>If {conditionText(raw)}</p>
      <p className="small muted">This has more parts than the form can show.</p>
      <div><Button onClick={() => setJson(true)}><Braces size={14} /> Edit as JSON</Button></div>
      {json && <JsonDialog title="Condition as JSON" value={raw as Row} check={(text) => { let next: unknown; try { next = JSON.parse(text); } catch (e) { throw new Error(`This is not valid JSON. ${(e as Error).message}`); } if (typeof next !== 'object' || next === null || Array.isArray(next) || !Object.keys(next).length) throw new Error('Enter a condition, for example {"metadata.plan": {"$eq": "paid"}}.'); return next as Row; }} onSave={(next) => { set({ conditions: next }, 'json'); setForm(toCondition(next)); }} onClose={() => setJson(false)} />}
    </>
  );
  const yes = form.kind === 'yesno';
  return (
    <>
      <Field label="Label" hint={KEY_HINT}><input value={form.key} spellCheck={false} placeholder="plan" onChange={(e) => put({ key: e.target.value }, 'key')} /></Field>
      <Field label="Comparison"><select value={form.op} onChange={(e) => { const op = e.target.value as Condition['op']; put({ op, ...(op === '$in' || op === '$contains' ? { kind: 'text' as const } : {}) }, 'op'); }}>{CONDITION_OPS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field>
      {(form.op === '$eq' || form.op === '$ne') && <Field label="Kind of value" hint="A number and the same number as text are not the same."><select value={form.kind} onChange={(e) => { const kind = e.target.value as ValueKind; put({ kind, value: kind === 'yesno' ? 'true' : yes ? '' : form.value }, 'kind'); }}>{VALUES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field>}
      {yes ? <Field label="Value"><select value={form.value} onChange={(e) => put({ value: e.target.value }, 'value')}><option value="true">Yes</option><option value="false">No</option></select></Field>
        : form.op === '$in' ? <Field label="Values" hint="One per line"><textarea rows={3} value={form.value} spellCheck={false} onChange={(e) => put({ value: e.target.value }, 'value')} /></Field>
        : <Field label="Value"><input value={form.value} spellCheck={false} placeholder={form.kind === 'number' ? '100' : 'paid'} onChange={(e) => put({ value: e.target.value }, 'value')} /></Field>}
    </>
  );
}

function Shares({ step, steps, targets, held, onHold, change, add }: { step: Step; steps: Step[]; targets: [string, string][]; held: string | null; onHold: (text: string | null) => void; change: (next: Step[], field?: string) => void; add: (output: string, kind: Kind) => void }) {
  const [rows, setRows] = useState(() => outputsOf(step).map(([name, to], key) => ({ key, share: name.replace('%', ''), to })));
  useEffect(() => () => onHold(null), []);
  const put = (next: typeof rows, field?: string) => {
    setRows(next);
    try { const made = setShares(steps, step.id, next.map((r): [string, string] => [r.share, r.to])), wrong = problemsOf(made).find((p) => p.step === step.id); if (wrong) throw new Error(wrong.text); onHold(null); change(made, field && `${step.id} ${field}`); } catch (e) { onHold((e as Error).message); }
  };
  const share = (at: number, text: string) => {
    const n = Number(text), other = rows.length === 2 && text.trim() && n > 0 && n < 100 ? String(Number((100 - n).toFixed(2))) : null;
    put(rows.map((r, i) => (i === at ? { ...r, share: text } : other ? { ...r, share: other } : r)), `share ${at}`);
  };
  return (
    <>
      <p className="muted small">Each request takes one of these ways by chance.</p>
      {rows.map((r, i) => (
        <Way key={r.key} label={`${r.share.trim() || '?'}% go to`} to={r.to} targets={targets} onChange={(to) => put(rows.map((x, n) => (n === i ? { ...x, to } : x)))} onAdd={(kind) => { if (!held) add(`${r.share.trim()}%`, kind); }}>
          <div className="row gw-share"><Field label={`Share ${i + 1}, in percent`}><input inputMode="decimal" value={r.share} onChange={(e) => share(i, e.target.value)} /></Field>{rows.length > 2 && <IconButton label={`Remove share ${i + 1}`} onClick={() => put(rows.filter((_, n) => n !== i))}><X size={14} /></IconButton>}</div>
        </Way>
      ))}
      <div><Button disabled={rows.length >= 5} onClick={() => put([...rows, { key: Math.max(...rows.map((r) => r.key)) + 1, share: '', to: rows[0]?.to ?? targets[0]?.[0] ?? '' }])}><Plus size={14} /> Add a way</Button></div>
    </>
  );
}
