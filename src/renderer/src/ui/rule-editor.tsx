import { useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, ExternalLink, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { actionName, type Phase } from '../data/phases';
import { bridge, call, CfError, enc, explain, get, useAction, useApi } from '../lib/api';
import { country, num } from '../lib/format';
import { ZONE } from '../data/resources';
import { visible, type Field as FieldDef, type Form, type Row } from '../lib/resource';
import { definition, everything, fieldOf, fieldsFor, fits, formsProblem, fromJson, groupsProblem, inWords, many, METHODS, OP_LABELS, OPS, ruleBody, toExpression, toForms, toGroups, type Condition, type Groups, type Rule, type RuleField, type Ruleset } from '../lib/rules';
import type { Zone } from '../lib/types';
import { ask, Async, Badge, Button, Card, Dialog, Empty, Field, FormError, IconButton, Switch } from './kit';
import { useResource } from './resource';
import { toast } from './toast';

const LANGUAGE = 'https://developers.cloudflare.com/ruleset-engine/rules-language/';

/** The rules of one phase, or null while there are none, which Cloudflare answers with 404. */
async function loadRules(zone: string, phase: string): Promise<Ruleset | null> {
  try {
    return await get<Ruleset>(`/zones/${zone}/rulesets/phases/${phase}/entrypoint`);
  } catch (error) {
    if (error instanceof CfError && error.status === 404) return null;
    throw error;
  }
}
const rulesKey = (zone: string, phase: string) => ['rules', zone, phase];
export const useRules = (zone: Zone, phase: string) => useApi(rulesKey(zone.id, phase), () => loadRules(zone.id, phase));

/** Adds a rule at the end. Asks for the list again, because creating it would replace rules that were added in the meantime. */
export async function addRule(zone: string, phase: string, rule: Row) {
  const base = `/zones/${zone}/rulesets`;
  const set = await loadRules(zone, phase);
  return call(set ? { method: 'POST', path: `${base}/${enc(set.id)}/rules`, body: rule } : { method: 'PUT', path: `${base}/phases/${phase}/entrypoint`, body: { rules: [rule] } });
}

/** A segmented control that is safe inside a form. */
export function Choice<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (value: T) => void }) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map(([id, text]) => <button key={id} type="button" aria-pressed={id === value} onClick={() => onChange(id)}>{text}</button>)}
    </div>
  );
}

export function FormInput({ field, value, onChange }: { field: FieldDef; value: Form[string]; onChange: (value: Form[string]) => void }) {
  const label = field.optional && field.type !== 'select' ? `${field.label} (optional)` : field.label;
  if (value === null) return <Field label={field.label}><span className="hint">This value is more detailed than this form can show, so it stays as it is. Use “Edit as JSON” to change it.</span></Field>;
  if (field.type === 'switch') return <div className="row between wide"><span>{field.label}</span><Switch label={field.label} checked={value === true} onChange={onChange} /></div>;
  if (field.type === 'checks') {
    const chosen = value as string[];
    return (
      <div className="field" role="group" aria-label={field.label}>
        <span>{field.label}</span>
        <div className="checks">
          {field.options!.map(([id, text]) => <label key={id}><input type="checkbox" checked={chosen.includes(id)} onChange={() => onChange(chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id])} /> {text}</label>)}
        </div>
      </div>
    );
  }
  const text = value as string;
  if (field.type === 'select') {
    const known = field.options!.some(([id]) => id === text);
    return (
      <Field label={label} hint={field.hint}>
        <select value={text} onChange={(e) => onChange(e.target.value)}>
          {(field.optional || !text) && <option value="">{field.placeholder ?? (field.optional ? 'Leave as it is' : 'Choose one')}</option>}
          {text && !known && <option>{text}</option>}
          {field.options!.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </Field>
    );
  }
  if (field.type === 'area') return <div className="wide"><Field label={label} hint={field.hint}><textarea rows={3} value={text} placeholder={field.placeholder} spellCheck={false} onChange={(e) => onChange(e.target.value)} /></Field></div>;
  return <Field label={label} hint={field.hint}><input value={text} placeholder={field.placeholder} inputMode={field.type === 'number' ? 'numeric' : undefined} autoComplete="off" spellCheck={false} onChange={(e) => onChange(e.target.value)} /></Field>;
}

/* ---------- Conditions ---------- */

// Codes that name something other than one present-day country or territory, or repeat another code.
const NOT_COUNTRIES = new Set('AC AN BU CP CQ CS DD DG DY EA EU EZ FX HV IC NH QO RH SU TA TP UK UN VD XA XB YD YU ZR ZZ'.split(' '));
let countries: [string, string][] | undefined;
export function allCountries(): [string, string][] {
  const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
  return (countries ??= [
    ...letters.flatMap((a) => letters.map((b) => a + b)).filter((c) => !NOT_COUNTRIES.has(c) && !['Unknown', c].includes(country(c))).map((c): [string, string] => [c, country(c)]).sort((a, b) => a[1].localeCompare(b[1])),
    ['T1', 'Tor network'], ['XX', 'Unknown country'],
  ]);
}
const choices = (field: RuleField): [string, string][] | null => (field.kind === 'country' ? allCountries() : field.kind === 'method' ? METHODS.map((m) => [m, m]) : null);
const clean = (field: RuleField, value: string) => (field.kind === 'ip' ? value.trim() : field.kind === 'number' ? value.trim().replace(/^as/i, '') : value);

function ValueInput({ field, op, values, onChange }: { field: RuleField; op: Condition['op']; values: string[]; onChange: (values: string[]) => void }) {
  const [typed, setTyped] = useState('');
  const options = choices(field);
  const label = `Value for ${field.label}`;
  if (!many(op)) {
    const value = values[0] ?? '';
    if (!options) return <input aria-label={label} value={value} placeholder={field.placeholder} spellCheck={false} autoComplete="off" onChange={(e) => onChange([clean(field, e.target.value)])} />;
    return (
      <select aria-label={label} value={value} onChange={(e) => onChange([e.target.value])}>
        {!options.some(([id]) => id === value) && <option value={value}>{value || 'Choose one'}</option>}
        {options.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select>
    );
  }
  // Texts may contain spaces and commas, so only the others are split at them.
  const add = (text: string) => {
    const parts = (field.kind === 'text' ? [text] : text.split(/[\s,]+/)).map((v) => clean(field, v)).filter(Boolean);
    if (parts.length) onChange([...new Set([...values, ...parts])]);
    setTyped('');
  };
  return (
    <div className="rule-values">
      {values.filter(Boolean).map((value) => (
        <span key={value} className="rule-value">
          <span className="break">{options?.find(([id]) => id === value)?.[1] ?? value}</span>
          <button type="button" aria-label={`Remove ${value}`} onClick={() => onChange(values.filter((v) => v !== value))}><X size={12} /></button>
        </span>
      ))}
      {options ? (
        <select aria-label={label} value="" onChange={(e) => add(e.target.value)}>
          <option value="">{values.some(Boolean) ? 'Add another' : 'Choose one'}</option>
          {options.filter(([id]) => !values.includes(id)).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      ) : (
        <input
          aria-label={label} value={typed} placeholder={values.some(Boolean) ? 'Add another, then press Enter' : `${field.placeholder}, then press Enter`} spellCheck={false} autoComplete="off"
          onChange={(e) => setTyped(e.target.value)}
          onBlur={() => add(typed)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); add(typed); }
            if (e.key === 'Backspace' && !typed) onChange(values.slice(0, -1));
          }}
        />
      )}
    </div>
  );
}

export const blank = (phase: string): Condition => ({ field: fieldsFor(phase).find((f) => f.phases)?.id ?? 'http.request.uri.path', op: 'eq', values: [''] });

export function Conditions({ groups, phase, onChange }: { groups: Groups; phase: string; onChange: (groups: Groups) => void }) {
  const change = (g: number, n: number, next: Condition | null) => {
    const group = next ? groups[g].map((c, i) => (i === n ? next : c)) : groups[g].filter((_, i) => i !== n);
    onChange(groups.flatMap((old, i) => (i !== g ? [old] : group.length ? [group] : [])));
  };
  const single = groups.flat().length === 1;
  return (
    <div className="rule-groups">
      {groups.map((group, g) => (
        <div key={g} className="rule-group" data-or={g > 0 || undefined}>
          {group.map((condition, n) => {
            const field = fieldOf(condition.field)!;
            const offered = fieldsFor(phase);
            return (
              <div key={n} className="rule-condition">
                <span className="muted small">{n ? 'and' : 'if'}</span>
                <select
                  aria-label="What to check" value={field.id}
                  onChange={(e) => {
                    const next = fieldOf(e.target.value)!;
                    const op = OPS[next.kind].includes(condition.op) ? condition.op : OPS[next.kind][0];
                    change(g, n, { field: next.id, op, values: next.kind === field.kind ? condition.values : next.kind === 'flag' || many(op) ? [] : [''] });
                  }}
                >
                  {(offered.includes(field) ? offered : [...offered, field]).map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
                </select>
                <select
                  aria-label="How to compare" value={condition.op}
                  onChange={(e) => {
                    const op = e.target.value as Condition['op'];
                    change(g, n, { ...condition, op, values: many(op) ? condition.values.filter(Boolean) : field.kind === 'flag' ? [] : [condition.values[0] ?? ''] });
                  }}
                >
                  {OPS[field.kind].map((op) => <option key={op} value={op}>{OP_LABELS[op]}</option>)}
                </select>
                {field.kind === 'flag' ? <span /> : <ValueInput key={field.kind} field={field} op={condition.op} values={condition.values} onChange={(values) => change(g, n, { ...condition, values })} />}
                <IconButton label="Remove condition" disabled={single} onClick={() => change(g, n, null)}><X size={15} /></IconButton>
                {condition.op.endsWith('wildcard') && <span className="rule-hint">* stands for any text. Upper and lower case count as the same.</span>}
              </div>
            );
          })}
          <Button className="rule-add" onClick={() => onChange(groups.map((old, i) => (i === g ? [...old, blank(phase)] : old)))}><Plus size={14} /> Add condition</Button>
        </div>
      ))}
      <Button onClick={() => onChange([...groups, [blank(phase)]])}><Plus size={14} /> Or match something else</Button>
    </div>
  );
}

/* ---------- One rule ---------- */

type View = 'all' | 'build' | 'text';

function RuleEditor({ phase, rule, save, onClose }: { phase: Phase; rule?: Rule; save: (body: Row) => Promise<unknown>; onClose: () => void }) {
  // Whole-domain rules are common for settings, but a mistake for rules that keep visitors out.
  const canAll = phase.where === 'rules' || phase.action === 'execute';
  const editable = !rule || fits(phase, rule);
  /** What the form started from. Properties that it does not show are taken from here. */
  const [base, setBase] = useState<Row | undefined>(rule);
  const [forms, setForms] = useState<Form[]>(() => (editable ? toForms(phase, rule) : []));
  const [name, setName] = useState<string>(rule?.description ?? '');
  const [expression, setExpression] = useState<string>(rule?.expression ?? (phase.action === 'execute' ? 'true' : ''));
  const [groups, setGroups] = useState<Groups | null>(() => (rule ? toGroups(rule.expression) : [[blank(phase.phase)]]));
  const [view, setView] = useState<View>(canAll && everything(expression) ? 'all' : groups ? 'build' : 'text');
  /** The expression to return to from "Every request". */
  const [kept, setKept] = useState('');
  const [json, setJson] = useState<string | null>(editable ? null : JSON.stringify(definition(rule!), null, 2));
  const [error, setError] = useState('');
  const [tries, setTries] = useState(0);
  const [busy, setBusy] = useState(false);

  const show = (next: View) => {
    if (next === view) return;
    setError('');
    if (next === 'all') { setKept(expression); setExpression('true'); return setView('all'); }
    const text = view === 'all' ? kept : expression;
    const found = text.trim() ? toGroups(text) : [[blank(phase.phase)]];
    setExpression(text);
    if (next === 'build' && !found) {
      setError('This expression has more detail than the conditions can show. It keeps working as text. Clear it to start again with conditions.');
      return setView('text');
    }
    if (next === 'build') setGroups(found);
    setView(next);
  };
  const build = (): Row => {
    const problem = (view === 'build' && groups && groupsProblem(groups)) || (!expression.trim() && 'Enter an expression.') || formsProblem(phase, forms);
    if (problem) throw new Error(problem);
    return ruleBody(phase, forms, { description: name, expression }, base);
  };
  const attempt = async (action: () => unknown) => {
    setError('');
    setTries((n) => n + 1);
    try { await action(); } catch (e) { setError(explain(e, phase.needs)); }
  };
  const switchJson = () => attempt(() => {
    if (json === null) return setJson(JSON.stringify(build(), null, 2));
    const next = fromJson(json);
    if (!fits(phase, next)) throw new Error('The form cannot show this rule. Save it here, or close to drop your changes.');
    const found = toGroups(next.expression);
    setBase(next);
    setForms(toForms(phase, next));
    setName(next.description ?? '');
    setExpression(next.expression);
    setGroups(found);
    setView(canAll && everything(next.expression) ? 'all' : found ? 'build' : 'text');
    setJson(null);
  });
  const submit = () => attempt(async () => {
    const body = json === null ? build() : fromJson(json);
    setBusy(true);
    try { await save(body); } finally { setBusy(false); }
  });
  const set = (index: number, path: string, value: Form[string]) => setForms((old) => old.map((f, i) => (i === index ? { ...f, [path]: value } : f)));

  const views: [View, string][] = [...(canAll ? [['all', 'Every request'] as [View, string]] : []), ['build', 'Conditions'], ['text', 'Expression']];
  return (
    <Dialog
      wide title={rule ? `Edit ${rule.description || 'rule'}` : phase.add ?? 'Add rule'} stay={busy} onClose={() => { if (!busy) onClose(); }} onSubmit={submit}
      footer={
        <>
          {editable && <Button className="left" onClick={switchJson}>{json === null ? 'Edit as JSON' : 'Back to the form'}</Button>}
          <Button disabled={busy} onClick={onClose}>Cancel</Button>
          <Button type="submit" kind="primary" busy={busy}>{rule ? 'Save rule' : phase.add ?? 'Add rule'}</Button>
        </>
      }
    >
      {json !== null ? (
        <>
          {!editable && <p className="muted">This rule does something that the form cannot show, so it is edited as JSON.</p>}
          <Field label="Rule" hint="Sent to Cloudflare exactly as written. It replaces the whole rule, so a property that you remove here is removed there."><textarea rows={16} value={json} spellCheck={false} onChange={(e) => setJson(e.target.value)} /></Field>
        </>
      ) : (
        <>
          <Field label="Name"><input value={name} placeholder="What this rule is for" onChange={(e) => setName(e.target.value)} /></Field>
          <section className="rule-part">
            <div className="row between wrap"><h3>When</h3><Choice label="Which requests" value={view} options={views} onChange={show} /></div>
            {view === 'all' && <p className="muted">The rule applies to every request to this domain.</p>}
            {view === 'build' && groups && (
              <>
                <Conditions groups={groups} phase={phase.phase} onChange={(next) => { setGroups(next); setExpression(toExpression(next)); }} />
                {!groupsProblem(groups) && <p className="mono muted break">{expression}</p>}
              </>
            )}
            {view === 'text' && (
              <>
                <textarea rows={4} aria-label="Expression" value={expression} placeholder={'http.request.uri.path eq "/admin"'} spellCheck={false} onChange={(e) => setExpression(e.target.value)} />
                <button type="button" className="link go small" onClick={() => bridge.openExternal(LANGUAGE)}>About Cloudflare’s Rules language <ExternalLink size={12} /></button>
              </>
            )}
          </section>
          <section className="rule-part">
            <h3>Then</h3>
            {forms.map((form, i) => {
              const fields = <div className="rule-fields">{visible(phase.fields, form, 'edit').map((f) => <FormInput key={f.path} field={f} value={form[f.path]} onChange={(v) => set(i, f.path, v)} />)}</div>;
              if (!phase.many) return <div key={i}>{fields}</div>;
              return <div key={i} className="rule-item">{fields}<IconButton label="Remove" disabled={forms.length === 1} onClick={() => setForms(forms.filter((_, n) => n !== i))}><X size={15} /></IconButton></div>;
            })}
            {phase.many && <Button className="rule-add" onClick={() => setForms([...forms, ...toForms(phase)])}><Plus size={14} /> {phase.many}</Button>}
            {phase.hint && <p className="muted small">{phase.hint}</p>}
          </section>
        </>
      )}
      <FormError error={error} attempt={tries} />
    </Dialog>
  );
}

/* ---------- All rules of a phase ---------- */

const TONE: Record<string, string> = { skip: 'allow' };

export function RuleList({ zone, phase, children }: { zone: Zone; phase: Phase; /** Shown above the rules. */ children?: ReactNode }) {
  const client = useQueryClient();
  const base = `/zones/${zone.id}/rulesets`;
  const key = rulesKey(zone.id, phase.phase);
  const query = useRules(zone, phase.phase);
  const [editing, setEditing] = useState<Rule | 'new' | null>(null);
  const ruleset = query.data;
  const rules = ruleset?.rules ?? [];
  const path = (rule: Rule, set = ruleset!) => `${base}/${enc(set.id)}/rules/${enc(rule.id)}`;
  /** The rule as it is at Cloudflare now, so that a change made elsewhere is not undone. */
  const current = async (rule: Rule) => {
    const set = await loadRules(zone.id, phase.phase);
    const now = set?.rules?.find((r) => r.id === rule.id);
    if (!set || !now) throw new Error('This rule no longer exists. It may have been deleted elsewhere.');
    return { set, now };
  };
  const named = (rule: Rule) => rule.description || 'Unnamed rule';
  // Offers the saved error pages by name. Without them, the name can still be typed.
  const assets = useResource(ZONE.snippets.find((d) => d.id === 'error-pages')!, zone, phase.phase === 'http_custom_errors').query.data?.rows;
  const form: Phase = assets?.length ? { ...phase, fields: phase.fields.map((f) => (f.path === 'action_parameters.asset_name' ? { ...f, type: 'select', options: assets.map((r): [string, string] => [r.name, r.name]), placeholder: undefined } : f)) } : phase;

  const toggle = useAction(async ({ rule, on }: { rule: Rule; on: boolean }) => {
    const { set, now } = await current(rule);
    return call({ method: 'PATCH', path: path(rule, set), body: { ...definition(now), enabled: on } });
  }, { success: (v) => `${named(v.rule)} is ${v.on ? 'on' : 'off'}`, refresh: [key], needs: phase.needs });
  const move = useAction(({ rule, position }: { rule: Rule; position: Row }) => call({ method: 'PATCH', path: path(rule), body: { position } }), { success: 'Rule moved', refresh: [key], needs: phase.needs });
  const remove = useAction((rule: Rule) => call({ method: 'DELETE', path: path(rule) }), { success: 'Rule deleted', refresh: [key], needs: phase.needs });
  const busy = toggle.isPending || move.isPending || remove.isPending;

  const save = async (body: Row) => {
    if (editing === 'new') await addRule(zone.id, phase.phase, body);
    else {
      const { set, now } = await current(editing!);
      if (now.version !== editing!.version) throw new Error('This rule was changed elsewhere after you opened it. Close this window and open the rule again, so that the other change is not lost.');
      await call({ method: 'PATCH', path: path(now, set), body });
    }
    toast.ok(editing === 'new' ? 'Rule added' : 'Rule saved');
    // Another rule may be open by now.
    setEditing((now) => (now === editing ? null : now));
    await client.invalidateQueries({ queryKey: key });
  };
  const askDelete = async (rule: Rule) => {
    if (await ask({ title: `Delete ${named(rule)}?`, body: phase.where === 'security' ? 'Requests that it handled are no longer checked by this rule.' : 'Requests that it handled are treated like all others.', action: 'Delete rule' })) remove.mutate(rule);
  };
  const add = <Button kind="primary" onClick={() => setEditing('new')}><Plus size={15} /> {phase.add ?? 'Add rule'}</Button>;

  return (
    <Card title={<><h2>{phase.title}</h2>{rules.length > 0 && <span className="count">{num(rules.length)}</span>}</>} actions={rules.length > 0 && add}>
      {children}
      <Async query={query} needs={phase.needs}>
        {() => !rules.length ? <Empty title={`No ${phase.title.toLowerCase()} yet`} action={add}>{phase.about}{phase.hint && <><br />{phase.hint}</>}</Empty> : (
          <>
            <div className="table-wrap">
              <table className="rule-table">
                <thead><tr><th>Order</th><th>Rule</th><th>Action</th><th>On</th><th><span className="sr">Change</span></th></tr></thead>
                <tbody>
                  {rules.map((rule, i) => {
                    const words = inWords(rule.expression), detail = phase.tell(rule), on = rule.enabled !== false;
                    return (
                      <tr key={rule.id} data-off={!on || undefined}>
                        <td className="muted">{i + 1}</td>
                        <td>
                          <button className="link break" onClick={() => setEditing(rule)}>{named(rule)}</button>
                          <div className={`rule-when small muted ${words ? '' : 'mono'}`} title={rule.expression}>{words ?? rule.expression}</div>
                        </td>
                        <td>
                          {!phase.action && <Badge status={TONE[rule.action] ?? rule.action} label={actionName(rule)} />}
                          {(phase.action || detail !== actionName(rule)) && <div className={`rule-when ${phase.action ? '' : 'small muted'}`} title={detail}>{detail}</div>}
                        </td>
                        <td><Switch label={named(rule)} checked={on} disabled={busy} onChange={(next) => toggle.mutate({ rule, on: next })} /></td>
                        <td className="end">
                          <IconButton label={`Move ${named(rule)} up`} disabled={busy || i === 0} onClick={() => move.mutate({ rule, position: { before: rules[i - 1].id } })}><ArrowUp size={15} /></IconButton>
                          <IconButton label={`Move ${named(rule)} down`} disabled={busy || i === rules.length - 1} onClick={() => move.mutate({ rule, position: { after: rules[i + 1].id } })}><ArrowDown size={15} /></IconButton>
                          <IconButton label={`Edit ${named(rule)}`} onClick={() => setEditing(rule)}><Pencil size={15} /></IconButton>
                          <IconButton label={`Delete ${named(rule)}`} danger disabled={busy} onClick={() => askDelete(rule)}><Trash2 size={15} /></IconButton>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {rules.length > 1 && <div className="table-foot"><span>Cloudflare checks the rules from top to bottom.</span></div>}
          </>
        )}
      </Async>
      {editing && <RuleEditor phase={form} rule={editing === 'new' ? undefined : editing} save={(body) => save(body).catch((e) => { void client.invalidateQueries({ queryKey: key }); throw e; })} onClose={() => setEditing(null)} />}
    </Card>
  );
}
