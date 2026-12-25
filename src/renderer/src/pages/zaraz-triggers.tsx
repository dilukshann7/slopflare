import { ArrowUpRight, Info, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useAccount } from '../lib/account';
import { get, useApi } from '../lib/api';
import { go } from '../lib/route';
import type { WorkerScript } from '../lib/types';
import { firesTooOften, listed, lookOf, LOOKS, matchOf, newId, newRule, OPS, ruleKind, RULES, ruleWords, same, triggerProblem, triggerUsers, triggerWords, variableProblem, variableUsers, type Rule, type Trigger, type Variable, type WorkerRef } from '../lib/zaraz';
import { ask, Button, Card, Dialog, Empty, Field, FormError, IconButton, Switch } from '../ui/kit';
import { toast } from '../ui/toast';
import type { PartProps } from './zaraz';
import { dashboard, saveLabel, useBusy, useSave, type Setup } from './zaraz-use';

/* ---------- Triggers ---------- */

export function Triggers({ zone, setup }: PartProps) {
  const { config } = setup.doc;
  const [open, setOpen] = useState<{ id?: string; seen: Setup } | null>(null);
  const save = useSave(zone), busy = useBusy(zone);
  const triggers = Object.entries(config.triggers ?? {});
  const remove = async (id: string, trigger: Trigger) => {
    const users = triggerUsers(config, id);
    if (users.length) {
      if (await ask({ title: `${trigger.name} is in use`, body: `${listed(users)} ${users.length === 1 ? 'uses' : 'use'} it. Choose another trigger there first, then delete this one.`, action: 'Show the tools', safe: true })) go('zones', zone.id, 'zaraz', 'tools');
      return;
    }
    if (await ask({ title: `Delete the trigger ${trigger.name}?`, body: 'No tool uses it.', action: 'Delete trigger' })) save.mutate({ seen: setup, change: (c) => { delete c.triggers[id]; }, done: 'Trigger deleted' });
  };
  const add = <Button kind="primary" disabled={busy} onClick={() => setOpen({ seen: setup })}><Plus size={15} /> Add trigger</Button>;
  return (
    <Card title={<><h2>Triggers</h2>{triggers.length > 0 && <span className="count">{triggers.length}</span>}</>} actions={triggers.length > 0 && add}>
      {!triggers.length ? <Empty title="No triggers yet" action={add}>A trigger says when a tool runs, for example when a page opens or when somebody clicks a button.</Empty> : (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Name</th><th>When</th><th>Used by</th><th><span className="sr">Change</span></th></tr></thead>
            <tbody>
              {triggers.map(([id, trigger]) => {
                const users = triggerUsers(config, id), builtIn = !!trigger.system;
                return (
                  <tr key={id}>
                    <td>
                      <div className="cell">{builtIn ? <span style={{ fontWeight: 500 }}>{trigger.name}</span> : <button className="link" disabled={busy} onClick={() => setOpen({ id, seen: setup })}>{trigger.name}</button>}</div>
                      {trigger.description && <div className="small faint cell" title={trigger.description}>{trigger.description}</div>}
                    </td>
                    <td className="break">{triggerWords(trigger)}</td>
                    <td><div className="cell" title={users.join('\n')}>{users.length ? listed(users) : <span className="muted">Nothing</span>}</div></td>
                    <td className="end">
                      {builtIn ? <span className="small muted">From Cloudflare</span> : (
                        <>
                          <IconButton label={`Edit ${trigger.name}`} disabled={busy} onClick={() => setOpen({ id, seen: setup })}><Pencil size={15} /></IconButton>
                          <IconButton label={`Delete ${trigger.name}`} danger disabled={busy} onClick={() => remove(id, trigger)}><Trash2 size={15} /></IconButton>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {open && <TriggerDialog key={open.id ?? ''} id={open.id} zone={zone} setup={open.seen} onClose={() => setOpen(null)} />}
    </Card>
  );
}

/** Lets the browser say whether it understands a CSS selector. */
function valid(selector: string): boolean {
  try {
    document.createDocumentFragment().querySelector(selector);
    return true;
  } catch {
    return false;
  }
}

function TriggerDialog({ id, zone, setup, onClose }: PartProps & { id?: string; onClose: () => void }) {
  const { config } = setup.doc;
  const start = id === undefined ? undefined : config.triggers[id];
  const [trigger, setTrigger] = useState<Trigger>(() => structuredClone(start) ?? { name: '', description: '', loadRules: [newRule('pageview', newId(config))], excludeRules: [] });
  const [problem, setProblem] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const save = useSave(zone, onClose);
  const rules = trigger.loadRules ?? [];
  const setRules = (loadRules: Rule[]) => setTrigger((t) => ({ ...t, loadRules }));
  // IDs of rules that were added in this window count too.
  const fresh = () => newId({ ...config, triggers: { ...config.triggers, '': trigger } });
  const users = id === undefined ? [] : triggerUsers(config, id);

  const submit = () => {
    setAttempt((n) => n + 1);
    if (start && same(start, trigger)) {
      toast.ok('Nothing was changed');
      return onClose();
    }
    const next = { ...trigger, name: trigger.name.trim() };
    const wrong = triggerProblem(next, start, valid);
    setProblem(wrong);
    if (!wrong) save.mutate({ seen: setup, dialog: true, done: start ? 'Trigger saved' : 'Trigger added', change: (c) => { c.triggers[id ?? newId(c)] = next; } });
  };
  return (
    <Dialog wide title={start ? `Edit ${start.name}` : 'Add trigger'} stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={submit} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending}>{start ? saveLabel(setup) : 'Add trigger'}</Button></>}>
      <p className="muted">{start ? (users.length ? `Decides when ${listed(users)} ${users.length === 1 ? 'runs' : 'run'}.` : 'No tool uses it yet.') : 'Afterwards, choose the trigger in a tool. Until then, nothing happens.'}</p>
      <div className="cols">
        <Field label="Name"><input value={trigger.name} placeholder="Newsletter sign-up" onChange={(e) => setTrigger((t) => ({ ...t, name: e.target.value }))} /></Field>
        <Field label="Description (optional)"><input value={trigger.description ?? ''} onChange={(e) => setTrigger((t) => ({ ...t, description: e.target.value }))} /></Field>
      </div>
      <div><h3>Rules</h3><p className="small muted">{rules.length > 1 ? 'It counts only when all rules are true.' : 'With several rules, it counts only when all are true.'}</p></div>
      {rules.map((rule, i) => (
        <RuleBox
          key={rule.id ?? i} rule={rule} number={i + 1} onChange={(next) => setRules(rules.map((r, n) => (n === i ? next : r)))}
          onRemove={rules.length > 1 ? () => setRules(rules.filter((_, n) => n !== i)) : undefined}
        />
      ))}
      <div className="row wrap"><Button onClick={() => setRules([...rules, newRule('match', fresh())])}><Plus size={14} /> Add rule</Button></div>
      {firesTooOften(rules) && (
        <div className="note-box"><Info size={16} /><div>This also counts for every other event on such a page, for example a click. For page views alone, add that rule. <button type="button" className="link go" onClick={() => setRules([newRule('pageview', fresh()), ...rules])}>Only when a page opens</button></div></div>
      )}
      {!!trigger.excludeRules?.length && (
        <div className="note-box"><Info size={16} /><div>It has exceptions, which stay as they are: {trigger.excludeRules.map(ruleWords).join('; ')}. <button type="button" className="link go" onClick={() => dashboard(zone)}>Change them in the dashboard</button></div></div>
      )}
      <FormError error={problem ?? save.error} attempt={attempt} />
    </Dialog>
  );
}

function RuleBox({ rule, number, onChange, onRemove }: { rule: Rule; number: number; onChange: (rule: Rule) => void; onRemove?: () => void }) {
  const kind = ruleKind(rule), s = rule.settings ?? {};
  // While somebody types a name such as Pageview, the rule must not turn into another kind.
  const [chosen, setChosen] = useState(kind);
  const known = RULES.find(([id]) => id === chosen);
  const set = (settings: Record<string, unknown>) => onChange({ ...rule, settings: { ...s, ...settings } });
  const whole = (text: string) => (/^\d+$/.test(text.trim()) ? Number(text) : text);
  const selector = (label: string, hint: string, placeholder: string) => <Field label={label} hint={hint}><input className="mono" value={String(s.selector ?? '')} placeholder={placeholder} spellCheck={false} onChange={(e) => set({ selector: e.target.value })} /></Field>;
  return (
    <div className="inset stack tight" role="group" aria-label={`Rule ${number}`}>
      <div className="row">
        <div className="grow">
          <select
            aria-label={`Kind of rule ${number}`} value={chosen} style={{ width: '100%' }}
            onChange={(e) => {
              setChosen(e.target.value);
              onChange(newRule(e.target.value, rule.id));
            }}
          >
            {!known && <option value={chosen}>A rule of another kind</option>}
            {RULES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </div>
        {onRemove && <IconButton label={`Remove rule ${number}`} danger onClick={onRemove}><Trash2 size={15} /></IconButton>}
      </div>
      <p className="small muted">{known ? known[2] : 'Only the dashboard shows this rule in full. It stays as it is.'}</p>
      {chosen === 'event' && <Field label="Name of the event" hint="Exactly as in zaraz.track() or dataLayer.push()."><input className="mono" value={rule.value ?? ''} placeholder="purchase" spellCheck={false} onChange={(e) => onChange({ ...rule, value: e.target.value })} /></Field>}
      {chosen === 'clickListener' && (
        <>
          <div className="cols">
            <Field label="Written as">
              <select value={String(s.type ?? 'css')} onChange={(e) => set({ type: e.target.value })}><option value="css">CSS selector</option><option value="xpath">XPath</option></select>
            </Field>
            <Field label="Hold the page (ms)" hint="Gives the tools time before the click leads to another page."><input inputMode="numeric" value={String(s.waitForTags ?? '')} onChange={(e) => set({ waitForTags: whole(e.target.value) })} /></Field>
          </div>
          {s.type === 'xpath' ? selector('What is clicked', 'An XPath expression.', "//button[contains(text(), 'Buy')]") : selector('What is clicked', 'An ID starts with #, a class starts with a dot.', '#buy-button')}
        </>
      )}
      {chosen === 'formSubmission' && (
        <>
          {selector('Which form', 'A CSS selector. An ID starts with #, a class starts with a dot.', '#newsletter')}
          <div className="row between"><div><div>Only without mistakes</div><div className="small muted">Does not count while the form still shows errors.</div></div><Switch label="Only without mistakes" checked={s.validate === true} onChange={(validate) => set({ validate })} /></div>
        </>
      )}
      {chosen === 'elementVisibility' && selector('Which part of the page', 'A CSS selector. An ID starts with #, a class starts with a dot.', '#prices')}
      {chosen === 'scrollDepth' && <Field label="How far" hint="A percentage such as 50%, or pixels such as 300px."><input value={String(s.positions ?? '')} onChange={(e) => set({ positions: e.target.value })} /></Field>}
      {chosen === 'timer' && (
        <div className="cols">
          <Field label="Time (ms)" hint="1000 is one second."><input inputMode="numeric" value={String(s.interval ?? '')} onChange={(e) => set({ interval: whole(e.target.value) })} /></Field>
          <Field label="How often" hint="1 counts once. A higher number starts the time again. 0 repeats it as long as the page is open."><input inputMode="numeric" value={String(s.limit ?? '')} onChange={(e) => set({ limit: whole(e.target.value) })} /></Field>
        </div>
      )}
      {chosen === 'match' && <MatchFields rule={rule} onChange={onChange} />}
    </div>
  );
}

function MatchFields({ rule, onChange }: { rule: Rule; onChange: (rule: Rule) => void }) {
  const found = lookOf(rule.match);
  // An unfinished name does not lead back to its kind.
  const [look, setLook] = useState(found.id);
  const [name, setName] = useState(found.name);
  const def = LOOKS.find((l) => l.id === look);
  const pick = (id: string, text: string) => {
    setLook(id);
    setName(text);
    onChange({ ...rule, match: matchOf(id, text) });
  };
  return (
    <>
      <div className="zaraz-match">
        <Field label="Look at">
          <select value={look} onChange={(e) => pick(e.target.value, e.target.value === 'own' ? rule.match ?? '' : '')}>
            {LOOKS.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
            <option value="own">An expression of your own</option>
          </select>
        </Field>
        <Field label="It"><select value={rule.op} onChange={(e) => onChange({ ...rule, op: e.target.value })}>{OPS.map(([id, text]) => <option key={id} value={id}>{text}</option>)}</select></Field>
        <Field label="Value"><input className="mono" value={rule.value ?? ''} placeholder={look === 'path' ? '/shop' : look === 'country' ? 'DE' : ''} spellCheck={false} onChange={(e) => onChange({ ...rule, value: e.target.value })} /></Field>
      </div>
      {def?.named && <Field label={def.named} hint="Letters, numbers and underscores."><input className="mono" value={name} spellCheck={false} onChange={(e) => pick(look, e.target.value)} /></Field>}
      {look === 'own' && <Field label="Expression" hint="In double curly brackets, in the language JSONata."><input className="mono" value={name} placeholder="{{ $lowercase(system.cookies.plan) }}" spellCheck={false} onChange={(e) => pick('own', e.target.value)} /></Field>}
    </>
  );
}

/* ---------- Variables ---------- */

const TYPES: Record<Variable['type'], string> = { string: 'Text', secret: 'Private text', worker: 'From a Worker' };

export function Variables({ zone, setup }: PartProps) {
  const { config } = setup.doc;
  const [open, setOpen] = useState<{ id?: string; seen: Setup } | null>(null);
  const save = useSave(zone), busy = useBusy(zone);
  const variables = Object.entries(config.variables ?? {});
  const remove = async (id: string, variable: Variable) => {
    const users = variableUsers(config, id);
    const found = users.length ? `It seems to be used by ${listed(users)}. Fields and rules that name it would get no value any more. If you still need them, take it out there first.` : 'Slopflare found no tool or trigger that uses it, but it may miss one. Look into the fields of your tools first if you are not sure.';
    if (await ask({ title: `Delete the variable ${variable.name}?`, body: `${found}${variable.type === 'secret' ? ' Its value is private and cannot be shown again.' : ''}`, action: 'Delete variable' })) save.mutate({ seen: setup, change: (c) => { delete c.variables[id]; }, done: 'Variable deleted' });
  };
  const add = <Button kind="primary" disabled={busy} onClick={() => setOpen({ seen: setup })}><Plus size={15} /> Add variable</Button>;
  return (
    <Card title={<><h2>Variables</h2>{variables.length > 0 && <span className="count">{variables.length}</span>}</>} actions={variables.length > 0 && add}>
      {!variables.length ? <Empty title="No variables yet" action={add}>A variable is a value that several tools and triggers share. If it changes, you change it once.</Empty> : (
        <>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Name</th><th>Kind</th><th>Value</th><th>Used by</th><th><span className="sr">Change</span></th></tr></thead>
              <tbody>
                {variables.map(([id, variable]) => {
                  const users = variableUsers(config, id);
                  const value = variable.type === 'worker' ? (variable.value as WorkerRef | undefined)?.escapedWorkerName : variable.type === 'string' ? String(variable.value ?? '') : undefined;
                  return (
                    <tr key={id}>
                      <td><div className="cell"><button className="link" disabled={busy} onClick={() => setOpen({ id, seen: setup })}>{variable.name}</button></div></td>
                      <td>{TYPES[variable.type] ?? variable.type}</td>
                      <td>{variable.type === 'secret' ? <span className="muted">Not shown</span> : <div className="cell mono" title={value}>{value}</div>}</td>
                      <td><div className="cell" title={users.join('\n')}>{users.length ? listed(users) : <span className="muted">No use found</span>}</div></td>
                      <td className="end">
                        <IconButton label={`Edit ${variable.name}`} disabled={busy} onClick={() => setOpen({ id, seen: setup })}><Pencil size={15} /></IconButton>
                        <IconButton label={`Delete ${variable.name}`} danger disabled={busy} onClick={() => remove(id, variable)}><Trash2 size={15} /></IconButton>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="table-foot"><span>To put a variable into a field of a tool, use the plus sign beside that field in the dashboard.</span><Button onClick={() => dashboard(zone)}><ArrowUpRight size={14} /> Open the dashboard</Button></div>
        </>
      )}
      {open && <VariableDialog key={open.id ?? ''} id={open.id} zone={zone} setup={open.seen} onClose={() => setOpen(null)} />}
    </Card>
  );
}

function useWorkers(enabled: boolean) {
  const account = useAccount();
  return useApi(['workers', account.id], () => get<WorkerScript[]>(`/accounts/${account.id}/workers/scripts`), { enabled });
}

function VariableDialog({ id, zone, setup, onClose }: PartProps & { id?: string; onClose: () => void }) {
  const { config } = setup.doc;
  const start: Variable | undefined = id === undefined ? undefined : config.variables[id];
  const [name, setName] = useState(start?.name ?? '');
  const [type, setType] = useState<Variable['type']>(start?.type ?? 'string');
  const [text, setText] = useState(start?.type === 'string' ? String(start.value ?? '') : '');
  const before = start?.type === 'worker' ? (start.value as WorkerRef | undefined) : undefined;
  const [tag, setTag] = useState(before?.workerTag ?? '');
  const [problem, setProblem] = useState<string>();
  const [attempt, setAttempt] = useState(0);
  const save = useSave(zone, onClose);
  const workers = useWorkers(type === 'worker');
  const usable = (workers.data ?? []).filter((w) => w.tag);

  const submit = () => {
    setAttempt((n) => n + 1);
    const worker = usable.find((w) => w.tag === tag);
    // The name of a Worker that stays the same is not sent again: Cloudflare keeps an ID of its own beside it.
    const value = type !== 'worker' ? text : tag === before?.workerTag ? before : worker && { escapedWorkerName: worker.id, workerTag: worker.tag! };
    const wrong = variableProblem(config, id, { name, type, value });
    setProblem(wrong);
    if (wrong) return;
    if (start && name.trim() === start.name && (type === 'secret' ? !text : same(value, start.value))) {
      toast.ok('Nothing was changed');
      return onClose();
    }
    save.mutate({
      seen: setup, dialog: true, done: start ? 'Variable saved' : 'Variable added',
      change: (c) => {
        const at = id ?? newId(c);
        c.variables[at] = { ...c.variables[at], name: name.trim(), type, ...(value && { value }) };
      },
    });
  };
  return (
    <Dialog title={start ? `Edit ${start.name}` : 'Add variable'} stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={submit} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending}>{start ? saveLabel(setup) : 'Add variable'}</Button></>}>
      <Field label="Name"><input value={name} placeholder="Shop currency" onChange={(e) => setName(e.target.value)} /></Field>
      {!start && (
        <Field label="Kind" hint={type === 'secret' ? 'For keys and tokens. Cloudflare does not show the value again.' : type === 'worker' ? 'A Worker of yours works out the value for every event.' : 'Everybody with access to Zaraz can read it.'}>
          <select value={type} onChange={(e) => setType(e.target.value as Variable['type'])}>{Object.entries(TYPES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
        </Field>
      )}
      {type === 'string' && <Field label="Value"><textarea rows={3} value={text} spellCheck={false} onChange={(e) => setText(e.target.value)} /></Field>}
      {type === 'secret' && <Field label={start ? 'New value' : 'Value'} hint={start ? 'Leave empty to keep the current one.' : undefined}><input type="password" autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} /></Field>}
      {type === 'worker' && (
        <Field label="Worker" hint={workers.error ? `Could not load your Workers: ${workers.error.message}` : 'Its answer becomes the value.'}>
          <select value={tag} onChange={(e) => setTag(e.target.value)}>
            {!usable.some((w) => w.tag === tag) && <option value={tag}>{before && tag === before.workerTag ? before.escapedWorkerName : workers.isLoading ? 'Loading' : usable.length ? 'Choose one' : 'There is no Worker yet'}</option>}
            {usable.map((w) => <option key={w.tag} value={w.tag}>{w.id}</option>)}
          </select>
        </Field>
      )}
      <FormError error={problem ?? save.error} attempt={attempt} />
    </Dialog>
  );
}

