import { Plus, X } from 'lucide-react';
import { useId, useState } from 'react';
import { useAccount } from '../lib/account';
import { call, enc, get, useAction, useApi } from '../lib/api';
import { dateTime } from '../lib/format';
import { changedSince, type Row } from '../lib/resource';
import { actionOf, DAYS, groupsProblem, isOver, KEEP, KIND_IDS, kindOf, KINDS, notesOf, OFFERED, OPS, opsOf, PARTS, placeFor, policyBody, read, sayPolicy, scheduleOf, selectorOf, selectorsFor, settingsBody, settingsOf, settingsProblem, single, timesProblem, valueName, write, type Condition, type Groups, type Kind, type Names, type Note, type Op, type Part, type Policy, type Schedule, type Source } from '../lib/zt-policy';
import { ask, Async, Button, Dialog, Field, FormError, IconButton } from '../ui/kit';
import { useResource } from '../ui/resource';
import { allCountries } from '../ui/rule-editor';
import { Notes, SwitchLine } from './access-parts';
import { NEEDS, RULES, sourcesIn, useAround, useGatewayNames, useListTypes } from './zt-gateway-parts';
import './rules.css';

export const policyKey = (account: string, id?: string) => ['gateway-policy', account, ...(id ? [id] : [])];
/** With what a new policy begins. */
export interface Start { name?: string; kind: Kind; action?: string; conditions?: Condition[]; /** The policy that decided about the entry of the log with which it begins. The new one has to stand before it. */ decided?: string; /** What a policy cannot change about that entry. */ remark?: string }
/** What Cloudflare blocks in its own examples: everything dangerous, and nothing that people could miss. */
export const DANGEROUS: Start = { name: 'Block dangerous websites', kind: 'dns', action: 'block', conditions: [{ field: 'security', op: 'is', values: ['68', '178', '80', '83', '176', '175', '117', '131', '134', '151', '153'] }] };

/* ---------- One condition ---------- */

/** From so many choices on, typing is faster than looking through a list. */
const MANY = 40;
function Values({ condition, options, names, onChange }: { condition: Condition; options?: [string, string][]; names: Names; onChange: (values: string[]) => void }) {
  const [typed, setTyped] = useState(''), listId = useId(), s = selectorOf(condition.field), { values } = condition, one = single(condition), full = one && values.length > 0;
  const nameOf = (v: string) => options?.find(([id]) => id === v)?.[1] ?? valueName(condition, v, names), left = options?.filter(([id]) => !values.includes(id)) ?? [];
  const add = (list: string[]) => { const clean = list.map((v) => v.trim()).filter(Boolean); if (clean.length) onChange(one ? clean.slice(0, 1) : [...new Set([...values, ...clean])]); setTyped(''); };
  const found = (text: string) => { const t = text.trim().toLowerCase(), exact = left.find(([, name]) => name.toLowerCase() === t); return exact ?? (left.filter(([, name]) => name.toLowerCase().includes(t)).length === 1 ? left.find(([, name]) => name.toLowerCase().includes(t)) : undefined); };
  /** Spaces belong to names and patterns, and stand between addresses. */
  const cut = (text: string) => (one || ['group', 'person', 'device', 'path'].includes(s.id) ? [text] : text.split(/[\s,;]+/));
  return (
    <div className="rule-values">
      {values.map((v) => <span key={v} className="rule-value"><span className="break">{nameOf(v)}</span><button type="button" aria-label={`Remove ${nameOf(v)}`} onClick={() => onChange(values.filter((x) => x !== v))}><X size={12} /></button></span>)}
      {full ? null : options && options.length <= MANY ? (left.length > 0 && (
        <select aria-label={s.label} value="" onChange={(e) => add([e.target.value])}><option value="">{values.length ? 'Add another' : 'Choose one'}</option>{left.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>
      )) : (
        <>
          <input
            aria-label={s.label} value={typed} list={options ? listId : undefined} spellCheck={false} autoComplete="off" placeholder={values.length ? 'Add another' : options ? 'Type to search' : `${s.placeholder}${one ? '' : ', then press Enter'}`}
            onChange={(e) => { const text = e.target.value, hit = options && left.find(([, name]) => name === text); if (hit) add([hit[0]]); else setTyped(text); }}
            onBlur={() => { if (!typed.trim()) return; if (options) { const hit = found(typed); if (hit) add([hit[0]]); } else add(cut(typed)); }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && typed.trim()) { e.preventDefault(); if (options) { const hit = found(typed); if (hit) add([hit[0]]); } else add(cut(typed)); }
              if (e.key === 'Backspace' && !typed) onChange(values.slice(0, -1));
            }}
          />
          {options && <datalist id={listId}>{left.map(([id, name]) => <option key={id} value={name} />)}</datalist>}
        </>
      )}
    </div>
  );
}

function ConditionLine({ condition: c, first, kind, part, names, listsOf, onChange, onRemove }: { condition: Condition; first: boolean; kind: Kind; part: Part; names: Names; listsOf: (type?: string) => [string, string][]; onChange: (c: Condition) => void; onRemove: () => void }) {
  const s = selectorOf(c.field), offered = selectorsFor(kind, part), choices = offered.includes(s) ? offered : [...offered, s], groups = [...new Set(choices.map((x) => x.group))];
  const known = s.from && names[s.from], options = c.op.endsWith('list') ? listsOf(s.list) : c.op.endsWith('like') ? undefined : s.from ? (known ?? (known === null ? undefined : [])) : s.options ? (s.options.length ? s.options : allCountries()) : undefined;
  const hint = c.op.endsWith('list') && !options?.length ? 'There is no list for this yet. Make one under Lists.' : c.op.endsWith('like') ? 'A regular expression, such as .*\\.example\\.com' : known === null ? 'The names could not be loaded, so enter the ID.' : s.from && known && !known.length ? 'There is nothing to choose yet.' : s.hint;
  const setOp = (op: Op) => onChange({ ...c, op, values: single({ field: c.field, op }) || single(c) ? [] : c.values });
  return (
    <div className="zg-condition">
      <span className="small muted">{first ? 'If' : 'and'}</span>
      <select aria-label="What is looked at" value={s.id} onChange={(e) => onChange({ field: e.target.value, op: opsOf(selectorOf(e.target.value))[0], values: [] })}>{groups.map((g) => <optgroup key={g} label={g}>{choices.filter((x) => x.group === g).map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</optgroup>)}</select>
      <select aria-label="Comparison" value={c.op} onChange={(e) => setOp(e.target.value as Op)}>{opsOf(s).map((op) => <option key={op} value={op}>{OPS[op]}</option>)}</select>
      {s.flag ? <span className="small muted">Needs no value</span> : <Values key={`${c.field} ${c.op}`} condition={c} options={options} names={names} onChange={(values) => onChange({ ...c, values })} />}
      <IconButton label={`Take out this condition: ${s.label}`} onClick={onRemove}><X size={15} /></IconButton>
      {hint && !s.flag && <span className="hint">{hint}</span>}
    </div>
  );
}

/* ---------- The conditions of one part ---------- */

interface Draft { /** Null while it is written by hand. */ groups: Groups | null; text: string }
const draftOf = (expression = ''): Draft => ({ groups: read(expression), text: expression });
/** What was not touched stays exactly as somebody wrote it. */
const textOf = (d: Draft, was = '') => (!d.groups ? d.text.trim() : JSON.stringify(d.groups) === JSON.stringify(read(was)) ? was : write(d.groups));
const TITLES: Record<Part, [title: string, about: string, add: string]> = {
  traffic: ['What it is about', 'Without a condition, it counts for everything.', 'Add a condition'], identity: ['For whom', 'Without a condition, it counts for everybody.', 'Choose people or devices'], device_posture: ['Only on some devices', 'A check looks at the state of a device, for example whether its disk is encrypted.', 'Choose a check'],
};
const FIRST: Record<Part, string> = { traffic: 'domain', identity: 'email', device_posture: 'passed' };

function PartForm({ part, kind, draft, names, listsOf, onChange }: { part: Part; kind: Kind; draft: Draft; names: Names; listsOf: (type?: string) => [string, string][]; onChange: (d: Draft) => void }) {
  const [title, about, add] = TITLES[part], { groups } = draft, fresh = (): Condition => { const s = selectorOf(selectorsFor(kind, part).some((x) => x.id === FIRST[part]) ? FIRST[part] : selectorsFor(kind, part)[0].id); return { field: s.id, op: opsOf(s)[0], values: [] }; };
  const set = (next: Groups) => onChange({ groups: next.filter((g) => g.length), text: draft.text }), understood = groups ? null : read(draft.text);
  return (
    <section className="rule-part" aria-label={title}>
      <div className="row between"><div><h3>{title}</h3>{(!groups || !groups.length || part !== 'traffic') && <p className="small muted">{about}</p>}</div>{groups ? groups.length > 0 && <button type="button" className="link small" onClick={() => onChange({ groups: null, text: write(groups) })}>Write it by hand</button> : understood && <button type="button" className="link small" onClick={() => onChange({ groups: understood, text: draft.text })}>Back to the form</button>}</div>
      {!groups ? (
        <Field label="Expression" hint={understood ? 'In the language of Gateway policies.' : 'Somebody wrote this by hand in a way that cannot be shown as a form. Without a change it stays as it is.'}><textarea rows={3} value={draft.text} spellCheck={false} onChange={(e) => onChange({ groups: null, text: e.target.value })} /></Field>
      ) : !groups.length ? <Button className="rule-add" onClick={() => set([[fresh()]])}><Plus size={14} /> {add}</Button> : (
        <div className="rule-groups">
          {groups.map((g, i) => (
            <div key={i} className="rule-group" data-or={i > 0 || undefined}>
              {g.map((c, n) => <ConditionLine key={n} condition={c} first={!n} kind={kind} part={part} names={names} listsOf={listsOf} onChange={(next) => set(groups.map((x, a) => (a === i ? x.map((y, b) => (b === n ? next : y)) : x)))} onRemove={() => set(groups.map((x, a) => (a === i ? x.filter((_, b) => b !== n) : x)))} />)}
              <Button className="rule-add" onClick={() => set(groups.map((x, a) => (a === i ? [...x, fresh()] : x)))}><Plus size={14} /> And</Button>
            </div>
          ))}
          <Button className="rule-add" onClick={() => set([...groups, [fresh()]])}><Plus size={14} /> Or something else</Button>
        </div>
      )}
    </section>
  );
}

/* ---------- When it counts ---------- */

const TEMPLATES: Record<string, Schedule> = { work: Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri'].map((d) => [d, '08:00-18:00'])), weekend: { sat: '00:00-24:00', sun: '00:00-24:00' }, night: Object.fromEntries(DAYS.map(([d]) => [d, '00:00-06:00,22:00-24:00'])) };
const ENDS: [string, string][] = [['', 'Never'], ['60', 'In 1 hour'], ['480', 'In 8 hours'], ['1440', 'In 1 day'], ['10080', 'In 7 days'], ['date', 'At a time of your choice']];
const zones = () => (Intl as unknown as { supportedValuesOf: (key: string) => string[] }).supportedValuesOf('timeZone');
/** For the field, which knows only local time. */
const local = (iso: string) => { const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16); };

function Times({ days, zone, onDays, onZone }: { days: Schedule; zone: string; onDays: (d: Schedule) => void; onZone: (z: string) => void }) {
  return (
    <>
      <div className="zg-days" role="group" aria-label="Days">
        {DAYS.map(([id, label]) => <div key={id}><label><input type="checkbox" checked={id in days} onChange={() => onDays(id in days ? Object.fromEntries(Object.entries(days).filter(([d]) => d !== id)) : { ...days, [id]: '08:00-18:00' })} /> {label}</label>{id in days ? <input aria-label={`Times on ${label}`} value={days[id]} placeholder="08:00-12:30,13:30-17:00" spellCheck={false} onChange={(e) => onDays({ ...days, [id]: e.target.value })} /> : <span className="small faint">Does not count</span>}</div>)}
      </div>
      <Field label="Time zone" hint="Without one, the clock at the place of the person counts, as far as Cloudflare can tell from the IP address."><select value={zone} onChange={(e) => onZone(e.target.value)}><option value="">Where the person is</option>{zone && !zones().includes(zone) && <option value={zone}>{zone}</option>}{zones().map((z) => <option key={z} value={z}>{z.replaceAll('_', ' ')}</option>)}</select></Field>
    </>
  );
}

/* ---------- The window ---------- */

interface Props { /** The ID of a policy that is there. Without it, a new one is made. */ id?: string; start?: Start; onSaved?: (id: string, kind: Kind) => void; onClose: () => void }
/** Loads the policy by itself, because it is compared with that before saving. */
export function PolicyDialog(props: Props) {
  const account = useAccount(), query = useApi(policyKey(account.id, props.id), () => get<Policy>(`/accounts/${account.id}/gateway/rules/${enc(props.id!)}`), { enabled: !!props.id });
  if (!props.id) return <PolicyForm {...props} />;
  return query.data ? <PolicyForm {...props} policy={query.data} /> : <Dialog title="Edit policy" onClose={props.onClose}><Async query={query} rows={3} bare needs={NEEDS}>{() => null}</Async></Dialog>;
}

function PolicyForm({ policy: given, start, onSaved, onClose }: Props & { policy?: Policy }) {
  // As it was when the window opened. It may be loaded again meanwhile.
  const [policy] = useState(given), account = useAccount(), base = `/accounts/${account.id}/gateway/rules`, { key, query: all, reload } = useResource(RULES), around = useAround();
  const [name, setName] = useState(policy?.name ?? start?.name ?? ''), [note, setNote] = useState(policy?.description ?? ''), [kind, setKind] = useState<Kind>(policy ? kindOf(policy) : (start?.kind ?? 'dns')), [action, setAction] = useState(policy?.action ?? start?.action ?? 'block'), [on, setOn] = useState(policy?.enabled ?? true);
  const [drafts, setDrafts] = useState<Record<Part, Draft>>(() => ({ traffic: policy ? draftOf(policy.traffic) : { groups: start?.conditions ? [start.conditions] : [], text: '' }, identity: draftOf(policy?.identity), device_posture: draftOf(policy?.device_posture) }));
  const [settings, setSettings] = useState(() => settingsOf(policy)), set = (change: Partial<typeof settings>) => setSettings((old) => ({ ...old, ...change }));
  const [days, setDays] = useState<Schedule>(() => scheduleOf(policy?.schedule)), [zone, setZone] = useState<string>(policy?.schedule?.time_zone ?? ''), [timed, setTimed] = useState(Object.keys(days).length > 0);
  const oldEnd = policy?.expiration?.expires_at, [end, setEnd] = useState(oldEnd ? 'keep' : ''), [date, setDate] = useState(''), [wrong, setWrong] = useState<string | null>(null), [attempt, setAttempt] = useState(0);

  const offered = PARTS.filter((part) => selectorsFor(kind, part).length > 0), dns = kind === 'dns' || kind === 'dns_resolver';
  const chooseKind = (next: Kind) => {
    setKind(next);
    setAction(OFFERED[next].includes(action) ? action : OFFERED[next][0]);
    // What this kind of traffic does not have is taken out.
    setDrafts((old) => Object.fromEntries(PARTS.map((part) => [part, { ...old[part], groups: old[part].groups?.map((g) => g.filter((c) => selectorOf(c.field).kinds.includes(next))).filter((g) => g.length) ?? null }])) as unknown as Record<Part, Draft>);
  };
  const expressions = Object.fromEntries(PARTS.map((part) => [part, offered.includes(part) || policy ? textOf(drafts[part], policy?.[part]) : ''])) as Record<Part, string>;
  const schedule = (): Row | null => (dns && timed && Object.keys(days).length ? { ...Object.fromEntries(DAYS.flatMap(([d]) => (days[d] ? [[d, days[d].replace(/\s/g, '')]] : []))), ...(zone ? { time_zone: zone } : {}) } : null);
  const expiration = (): Row | null => (kind !== 'dns' || !end ? null : end === 'keep' ? policy!.expiration! : end === 'date' ? { expires_at: new Date(date).toISOString() } : { expires_at: new Date(Date.now() + Number(end) * 60_000).toISOString().replace(/\.\d+Z$/, 'Z'), duration: Number(end) });
  const now = { ...policy, action, filters: [kind], ...expressions, rule_settings: settingsBody(kind, action, settings, policy?.action === action ? (policy.rule_settings ?? {}) : {}), schedule: schedule() };
  const wanted = offered.map((part) => drafts[part].groups ?? []).flat(2).flatMap((c): Source[] => (c.op.endsWith('list') ? ['lists'] : selectorOf(c.field).from ? [selectorOf(c.field).from!] : []));
  const names = useGatewayNames([...new Set([...sourcesIn([now]), ...wanted])]), listsOf = useListTypes(PARTS.some((part) => drafts[part].groups?.flat().some((c) => c.op.endsWith('list')))), notes = notesOf(now, around);
  const place = !policy && all.data ? placeFor(all.data.rows as Policy[], now, start?.decided) : undefined, warnings: Note[] = [...(start?.remark && kind === start.kind ? [{ level: 'warn' as const, text: start.remark }] : []), ...(place?.notes ?? []), ...notes];

  const problem = (): string | null => (!name.trim() ? 'Enter a name.' : start?.decided && !place ? (all.error ? 'Your other policies could not be read, so it is not known where this one has to stand. Close this window and try it again.' : 'Your other policies are still loading. Try it again in a moment.') : settingsProblem(kind, action, settings) ?? offered.map((part) => drafts[part].groups && groupsProblem(drafts[part].groups!)).find(Boolean)
    ?? (dns && timed ? (!Object.keys(days).length ? 'Choose at least one day, or let the policy count all the time.' : DAYS.map(([d, label]) => { const p = d in days && timesProblem(days[d].replace(/\s/g, '')); return p ? `${label}: ${p}` : null; }).find(Boolean)) : null)
    ?? (kind === 'dns' && end === 'date' && !(Date.parse(date) > Date.now()) ? 'Choose an end in the future.' : null) ?? (kind === 'dns' && end === 'keep' && on && isOver(policy!) ? 'The end of this policy is over, so it does nothing. Choose a new end, or none.' : null) ?? null);
  const save = useAction(async () => {
    const change: Row = { name: name.trim(), description: note.trim(), action, enabled: on, filters: [kind], ...expressions, schedule: schedule(), expiration: expiration() };
    if (policy) {
      const fresh = await get<Policy>(`${base}/${enc(policy.id)}`);
      if (changedSince(policy, fresh, {}, { keep: KEEP })) throw new Error('This policy was changed elsewhere after you opened it, so nothing was saved. Close this window and open it again.');
      await call({ method: 'PUT', path: `${base}/${enc(policy.id)}`, body: policyBody(fresh, { ...change, rule_settings: settingsBody(kind, action, settings, policyBody(fresh, { action }).rule_settings) }) });
      return onSaved?.(policy.id, kind);
    }
    const { precedence, away, text, notes: said } = placeFor((await reload()).rows as Policy[], now, start?.decided);
    if (start?.decided && JSON.stringify([text, said]) !== JSON.stringify([place?.text, place?.notes])) throw new Error('Somebody else changed your policies meanwhile, so nothing was saved. Look at the place of this one again, then add it.');
    // Without a free number, the others make room first. Their order stays the same.
    if (away.length) await call({ method: 'PATCH', path: base, body: away });
    const { result } = await call<Policy>({ method: 'POST', path: base, body: policyBody({}, { ...change, rule_settings: settingsBody(kind, action, settings), precedence }) });
    if (result?.id) onSaved?.(result.id, kind);
  }, { success: policy ? 'Policy saved' : on ? 'Policy added' : 'Policy added, but not turned on', refresh: [key, policyKey(account.id)], needs: NEEDS, inline: true, onDone: onClose });
  const submit = async () => {
    if (save.isPending) return;
    const text = problem(), bad = notes.filter((n) => n.level === 'bad');
    setAttempt((n) => n + 1);
    setWrong(text);
    if (text) return;
    const sure = !on || (!bad.length && !policy) || (await ask({ title: policy ? `Save ${policy.name}?` : `Add ${name.trim()}?`, action: policy ? 'Save policy' : 'Add policy', safe: !bad.length, typeToConfirm: bad.length ? 'block' : undefined, body: <div className="stack tight"><p>{sayPolicy(now, names)}</p><Notes list={bad} /><p>This counts for everybody within about a minute.</p></div> }));
    if (sure) save.mutate();
  };
  const choice = (id: string) => <option key={id} value={id}>{actionOf(id).label}</option>, info = actionOf(action);
  return (
    <Dialog wide title={policy ? `Edit ${policy.name}` : 'New policy'} stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={submit} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending}>{policy ? 'Save policy' : 'Add policy'}</Button></>}>
      <Field label="Name"><input value={name} placeholder="Block dangerous websites" autoComplete="off" onChange={(e) => setName(e.target.value)} /></Field>
      {!policy && <div className="field" role="group" aria-label="Kind of traffic"><span>Kind of traffic</span><div className="ac-kinds zg-kinds">{KIND_IDS.map((id) => <button key={id} type="button" aria-pressed={kind === id} onClick={() => chooseKind(id)}><b>{KINDS[id].title}</b><span className="small muted">{KINDS[id].about}</span></button>)}</div></div>}
      {kind !== 'dns_resolver' && kind !== 'egress' && <Field label="What happens" hint={info.hint}><select value={action} onChange={(e) => setAction(e.target.value)}>{[...OFFERED[kind], ...(OFFERED[kind].includes(action) ? [] : [action])].map(choice)}</select></Field>}
      <ActionFields kind={kind} action={action} settings={settings} set={set} />
      {offered.map((part) => <PartForm key={part} part={part} kind={kind} draft={drafts[part]} names={names} listsOf={listsOf} onChange={(d) => setDrafts((old) => ({ ...old, [part]: d }))} />)}
      <details className="ac-more" open={timed || !!oldEnd || !!note}>
        <summary>{dns ? 'Times and a remark' : 'A remark'}</summary>
        <div className="stack">
          {dns && <Field label="When it counts"><select value={timed ? 'own' : ''} onChange={(e) => { const v = e.target.value; setTimed(!!v); if (TEMPLATES[v]) setDays(TEMPLATES[v]); }}><option value="">All the time</option><option value="work">On workdays from 8 to 18</option><option value="weekend">On weekends</option><option value="night">At night from 22 to 6</option><option value="own">At these times</option></select></Field>}
          {dns && timed && <Times days={days} zone={zone} onDays={setDays} onZone={setZone} />}
          {kind === 'dns' && <Field label="Ends" hint="The policy turns itself off then."><select value={end} onChange={(e) => { setEnd(e.target.value); if (e.target.value === 'date' && !date) setDate(local(new Date(Date.now() + 86_400_000).toISOString())); }}>{oldEnd && <option value="keep">{isOver(policy!) ? `It ended ${dateTime(oldEnd)}` : `As it is: ${dateTime(oldEnd)}`}</option>}{ENDS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field>}
          {kind === 'dns' && end === 'date' && <Field label="End"><input type="datetime-local" value={date} onChange={(e) => setDate(e.target.value)} /></Field>}
          <Field label="Description (optional)"><input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        </div>
      </details>
      <SwitchLine title="On" about={on ? 'It counts as soon as you save it.' : 'It is saved, but does nothing until you turn it on.'} checked={on} onChange={setOn} />
      <section className="ac-preview" aria-live="polite"><h3>In plain words</h3><p>{offered.some((part) => drafts[part].groups && groupsProblem(drafts[part].groups!)) ? 'Fill in the conditions. What the policy does then stands here.' : sayPolicy(now, names)}</p>{place?.text && <p className="small muted">{place.text}</p>}<Notes list={warnings} /></section>
      <FormError error={wrong ?? save.error} attempt={attempt} />
    </Dialog>
  );
}

const FILES: [string, string][] = ['exe', 'pdf', 'doc', 'docm', 'docx', 'rtf', 'ppt', 'pptx', 'xls', 'xlsm', 'xlsx', 'zip', 'rar'].map((v) => [v, v.toUpperCase()]);
function ActionFields({ kind, action, settings: s, set }: { kind: Kind; action: string; settings: ReturnType<typeof settingsOf>; set: (change: Partial<ReturnType<typeof settingsOf>>) => void }) {
  if (action === 'block') return (
    <>
      {kind === 'dns' && <SwitchLine title="Show a page that says it is blocked" about="Without it, the browser only says that the website cannot be reached. The page needs the certificate of Cloudflare on the device." checked={s.page} onChange={(page) => set({ page })} />}
      {(kind === 'http' || (kind === 'dns' && s.page)) && <Field label="Text on that page (optional)"><input value={s.reason} placeholder="Ask the support team if you need this website." onChange={(e) => set({ reason: e.target.value })} /></Field>}
      <SwitchLine title="Also tell people on their device" about="The Cloudflare client shows a notification. Needs an Enterprise plan." checked={s.notify} onChange={(notify) => set({ notify })} />
      {s.notify && <Field label="Notification (optional)"><input value={s.message} maxLength={100} placeholder="This website is blocked." onChange={(e) => set({ message: e.target.value })} /></Field>}
    </>
  );
  if (action === 'allow' && kind === 'http') return <Field label="If the certificate of a website is not in order"><select value={s.cert} onChange={(e) => set({ cert: e.target.value })}><option value="error">Show an error</option><option value="block">Block it</option><option value="pass_through">Let people through, which is not safe</option></select></Field>;
  if (action === 'override') return <Field label="Answer with" hint="IP addresses, one per line, or one hostname."><textarea rows={2} value={s.answer} placeholder="10.0.0.53" spellCheck={false} onChange={(e) => set({ answer: e.target.value })} /></Field>;
  if (action === 'l4_override') return <div className="rule-fields"><Field label="IP address"><input value={s.ip} placeholder="10.0.0.10" spellCheck={false} onChange={(e) => set({ ip: e.target.value })} /></Field><Field label="Port (optional)"><input inputMode="numeric" value={s.port} placeholder="The same" onChange={(e) => set({ port: e.target.value })} /></Field></div>;
  if (action === 'redirect') return <><Field label="People land on"><input value={s.to} placeholder="https://intranet.example.com/blocked" spellCheck={false} onChange={(e) => set({ to: e.target.value })} /></Field><SwitchLine title="Keep the path" about="What stood behind the domain is put behind the new address." checked={s.path} onChange={(path) => set({ path })} /></>;
  if (action === 'quarantine') return <div className="field" role="group" aria-label="Kinds of files"><span>Kinds of files</span><div className="checks">{FILES.map(([id, label]) => <label key={id}><input type="checkbox" checked={s.files.includes(id)} onChange={() => set({ files: s.files.includes(id) ? s.files.filter((f) => f !== id) : [...s.files, id] })} /> {label}</label>)}</div></div>;
  if (kind === 'dns_resolver') return <Field label="DNS servers that answer" hint={s.other ? 'Empty leaves it as it is: 1.1.1.1 or your internal DNS answers.' : 'One per line. A port can follow, as in 10.0.0.53:5353.'}><textarea rows={2} value={s.servers} placeholder="10.0.0.53" spellCheck={false} onChange={(e) => set({ servers: e.target.value })} /></Field>;
  if (kind === 'egress') return <div className="rule-fields"><Field label="IPv4 address" hint="Empty for the shared addresses of Cloudflare."><input value={s.exit} placeholder="192.0.2.2" spellCheck={false} onChange={(e) => set({ exit: e.target.value })} /></Field><Field label="IPv6 range"><input value={s.exit6} placeholder="2001:db8::/64" spellCheck={false} onChange={(e) => set({ exit6: e.target.value })} /></Field><Field label="Second IPv4 address (optional)"><input value={s.exitBackup} spellCheck={false} onChange={(e) => set({ exitBackup: e.target.value })} /></Field></div>;
  return null;
}
