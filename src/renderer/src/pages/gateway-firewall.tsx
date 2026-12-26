import { Info, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { dlpProfiles } from '../data/zerotrust';
import { explain } from '../lib/api';
import { CATEGORIES, dlpEffects, dlpProblem, guardrailEffects, guardrailsBody, guardrailsOf, isOldDlp, join, rulesOf, sameGuardrails, toRules, type Dlp, type DlpRule, type Guardrails, type Side, type Verdict } from '../lib/gateway-rules';
import { useLeaveGuard } from '../lib/leave';
import { go } from '../lib/route';
import { ask, Badge, Button, Card, Empty, Field, IconButton, Switch } from '../ui/kit';
import { useResource } from '../ui/resource';
import { useSettings, type GatewayTabProps } from './gateway-data';
import { Effects, Line, SaveDialog } from './gateway-parts';

/** What must not get through: unsafe texts, and data that may not leave the company. */
export function GatewayFirewall({ gateway }: GatewayTabProps) {
  return <div className="gw-fire"><Unsafe gateway={gateway} /><Sensitive gateway={gateway} /></div>;
}

/* ---------- Unsafe content ---------- */

const SIDES: [Side, string][] = [['prompt', 'Prompts'], ['response', 'Answers']];
const CHOICES: [Verdict | '', string][] = [['', 'Allow'], ['FLAG', 'Mark'], ['BLOCK', 'Block']];

function Unsafe({ gateway: g }: Pick<GatewayTabProps, 'gateway'>) {
  const save = useSettings(g.id), now = guardrailsOf(g);
  /** What was chosen, together with what it was chosen for. */
  const [draft, setDraft] = useState<{ next: Guardrails; was: typeof g } | null>(null);
  const shown = draft?.next ?? now, changed = !!draft && !sameGuardrails(draft.next, now), moved = changed && !sameGuardrails(guardrailsOf(draft.was), now);
  useLeaveGuard(() => changed, { title: 'Leave without saving?', body: 'What you chose for unsafe content is not saved.', action: 'Discard changes' });
  const set = (side: Side, ids: string[], verdict: string) => {
    const next = { ...shown[side] };
    for (const id of ids) if (verdict) next[id] = verdict as Verdict; else delete next[id];
    setDraft({ next: { ...shown, [side]: next }, was: changed ? draft.was : g });
  };
  const submit = async () => {
    if (!draft) return;
    const { lines, blocks } = guardrailEffects(now, shown);
    if (!(await ask({ title: guardrailsBody(shown) ? 'Save what is checked?' : 'Turn off the check for unsafe content?', body: <Effects lines={lines} />, action: 'Save', safe: !blocks && !!guardrailsBody(shown) }))) return;
    try { await save.mutateAsync({ change: { guardrails: guardrailsBody(shown) }, seen: draft.was, done: 'Unsafe content: saved' }); setDraft(null); } catch { /* A message says why, and the choices stay. */ }
  };
  const idsOf = (side: Side) => CATEGORIES.map(([id]) => id).filter((id) => side === 'prompt' || id !== 'P1' || now.response.P1);
  const all = (side: Side) => { const values = new Set(idsOf(side).map((id) => shown[side][id] ?? '')); return values.size === 1 ? [...values][0] : 'mixed'; };
  const kinds = [...Object.values(now.prompt), ...Object.values(now.response)];
  return (
    <Card title={<><h2>Unsafe content</h2>{kinds.length ? <Badge status="on" label={kinds.includes('BLOCK') ? 'Blocks' : 'Marks'} /> : <Badge status="off" label="Off" />}</>} actions={changed && <><Button disabled={save.isPending} onClick={() => setDraft(null)}>Discard</Button><Button kind="primary" busy={save.isPending} disabled={moved} onClick={submit}>Save</Button></>}>
      {moved && <div className="note-box gw-note" role="status"><Info size={16} /><div className="grow">This was changed elsewhere while you were choosing. Discard your choices to see what is saved now.</div></div>}
      <p className="muted small gw-lead">A small model of Workers AI reads each text. Marked ones show up in the logs, blocked ones do not get through.</p>
      <div className="table-wrap">
        <table className="gw-verdicts">
          <thead><tr><th>Topic</th>{SIDES.map(([side, label]) => <th key={side}>{label}</th>)}</tr></thead>
          <tbody>
            <tr>
              <td><b>All topics</b></td>
              {SIDES.map(([side, label]) => <td key={side}><select aria-label={`${label}: all topics`} disabled={save.isPending} value={all(side)} onChange={(e) => set(side, idsOf(side), e.target.value)}>{all(side) === 'mixed' && <option value="mixed" disabled>Mixed</option>}{CHOICES.map(([id, text]) => <option key={id} value={id}>{text}</option>)}</select></td>)}
            </tr>
            {CATEGORIES.map(([id, name, about]) => (
              <tr key={id}>
                <td title={about}>{name}</td>
                {SIDES.map(([side, label]) => (
                  <td key={side}>
                    {idsOf(side).includes(id) ? <select className={{ BLOCK: 'gw-block', FLAG: 'gw-flag' }[shown[side][id] ?? '']} aria-label={`${label}: ${name}`} disabled={save.isPending} value={shown[side][id] ?? ''} onChange={(e) => set(side, [id], e.target.value)}>{CHOICES.map(([v, text]) => <option key={v} value={v}>{text}</option>)}</select> : <span className="faint small">Only in prompts</span>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

/* ---------- Sensitive data ---------- */

const where = (check: DlpRule['check']) => (check.length > 1 ? 'Prompts and answers' : check[0] === 'RESPONSE' ? 'Answers' : 'Prompts');

function Sensitive({ gateway: g }: Pick<GatewayTabProps, 'gateway'>) {
  const dlp = g.dlp as Dlp | null | undefined, rules = rulesOf(dlp), old = isOldDlp(dlp) ? dlp : null;
  const save = useSettings(g.id), form = useSettings(g.id, true);
  const profiles = useResource(dlpProfiles).query;
  /** The rule that is open, and the gateway as it was then, because all rules are sent together. */
  const [open, setOpen] = useState<{ rule?: DlpRule; was: typeof g } | null>(null);
  const names = Object.fromEntries((profiles.data?.rows ?? []).map((p) => [p.id, p.name as string]));
  const set = (next: Dlp, done: string) => save.mutate({ change: { dlp: next }, seen: g, done });
  /** Blocking says first what it does to apps. */
  const sure = async (rule: Pick<DlpRule, 'action' | 'check' | 'profiles'>, title: string, action: string) => rule.action !== 'BLOCK' || ask({ title, body: <Effects lines={dlpEffects(rule, names)} />, action });
  const turn = async (on: boolean) => {
    if (!dlp) return;
    const active = old ? [{ action: old.action, profiles: old.profiles, check: ['REQUEST', 'RESPONSE'] as DlpRule['check'] }] : rules.filter((r) => r.enabled);
    const yes = await ask(on ? { title: 'Look for sensitive data?', body: <Effects lines={active.length ? [...new Set(active.flatMap((r) => dlpEffects(r, names)))] : ['No rule is on, so nothing happens yet.']} />, action: 'Turn on', safe: !active.some((r) => r.action === 'BLOCK') } : { title: 'Stop looking for sensitive data?', body: 'Prompts and answers with sensitive data get through from now on, and the logs do not mark them. The rules stay.', action: 'Turn off' });
    if (yes) set({ ...dlp, enabled: on }, on ? 'Cloudflare looks for sensitive data now' : 'Cloudflare does not look for sensitive data any more');
  };
  const remove = async (rule: DlpRule) => {
    if (await ask({ title: `Delete the rule “${rule.id}”?`, body: `${where(rule.check)} with ${join(rule.profiles.map((id) => names[id] ?? id), 'or')} are ${rule.action === 'BLOCK' ? 'not blocked' : 'not marked'} by it any more.`, action: 'Delete rule' })) set({ enabled: !!dlp?.enabled, policies: rules.filter((r) => r.id !== rule.id) }, 'Rule deleted');
  };
  const convert = async () => {
    if (await ask({ title: 'Change to several rules?', body: 'This gateway has the older form with one setting for everything. It becomes the first rule, which does the same. Then you can add more, with other profiles and actions. The older form does not come back.', action: 'Change', safe: true })) set(toRules(old!), 'You can add more rules now');
  };
  const store = async (rule: DlpRule, { rule: before, was }: NonNullable<typeof open>) => {
    const dlp = was.dlp as Dlp | null | undefined, rules = rulesOf(dlp), old = isOldDlp(dlp) ? dlp : null;
    const blocksMore = rule.enabled && rule.action === 'BLOCK' && (!before?.enabled || before.action !== 'BLOCK' || JSON.stringify([before.check, before.profiles]) !== JSON.stringify([rule.check, rule.profiles]));
    if ((dlp?.enabled ?? true) && blocksMore && !(await sure(rule, 'Block from now on?', 'Block'))) return false;
    const next: Dlp = old ? { ...old, action: rule.action, profiles: rule.profiles } : { enabled: dlp?.enabled ?? true, policies: before ? rules.map((r) => (r.id === before.id ? { ...r, ...rule } : r)) : [...rules, rule] };
    if (JSON.stringify(next) !== JSON.stringify(dlp)) await form.mutateAsync({ change: { dlp: next }, seen: was, done: 'Rule saved' });
  };
  const add = <Button onClick={() => setOpen({ was: g })}><Plus size={14} /> Add rule</Button>;
  const listed = (ids: string[]) => ids.map((id) => names[id] ?? id).join(', ') || 'No profile';
  const single: DlpRule | null = old && { id: 'Everything', enabled: old.enabled, action: old.action, check: ['REQUEST', 'RESPONSE'], profiles: old.profiles };
  return (
    <Card title={<><h2>Sensitive data</h2>{!!dlp && (old || rules.length > 0) && <Badge status={dlp.enabled ? 'on' : 'off'} label={dlp.enabled ? 'On' : 'Off'} />}</>} actions={(old || rules.length > 0) && <>{!old && add}<Switch label="Look for sensitive data" checked={!!dlp?.enabled} disabled={save.isPending} onChange={turn} /></>}>
      {!old && !rules.length ? <Empty title="Nothing is looked for" action={add}>Cloudflare can find card numbers, keys, health data and your own words in prompts and answers, and mark or block them.</Empty> : (
        <>
          <p className="muted small gw-lead">Cloudflare looks for the profiles of Data loss prevention in each text.{!dlp?.enabled && ' It is off, so the rules do nothing.'}</p>
          {single && <Line title={old!.action === 'BLOCK' ? 'Block' : 'Mark in the logs'} control={<span className="row gw-tools"><Button onClick={() => setOpen({ rule: single, was: g })}><Pencil size={13} /> Change</Button><Button disabled={save.isPending} onClick={convert}>Use several rules</Button></span>}>{listed(old!.profiles)}</Line>}
          {rules.map((r) => (
            <Line key={r.id} title={<>{r.id} <span className={`badge ${r.action === 'BLOCK' ? 'bad' : 'warn'}`}>{r.action === 'BLOCK' ? 'Block' : 'Mark'}</span></>} control={<span className="row gw-tools">
              <IconButton label={`Change ${r.id}`} onClick={() => setOpen({ rule: r, was: g })}><Pencil size={15} /></IconButton>
              <IconButton danger label={`Delete ${r.id}`} disabled={save.isPending} onClick={() => remove(r)}><Trash2 size={15} /></IconButton>
              <Switch label={`Rule ${r.id}`} checked={r.enabled} disabled={save.isPending} onChange={async (on) => { if (!on || !dlp?.enabled || (await sure(r, `Turn on “${r.id}”?`, 'Turn on'))) set({ enabled: !!dlp?.enabled, policies: rules.map((x) => (x.id === r.id ? { ...x, enabled: on } : x)) }, on ? 'Rule turned on' : 'Rule turned off'); }} />
            </span>}>
              {where(r.check)}<br /><span className="break">{listed(r.profiles)}</span>
            </Line>
          ))}
          {profiles.error && <p className="small muted gw-lead">The names of the profiles could not be loaded. {explain(profiles.error, dlpProfiles.needs)}</p>}
        </>
      )}
      {open && <RuleDialog rule={open.rule} fixed={isOldDlp(open.was.dlp as Dlp)} others={rulesOf(open.was.dlp as Dlp).filter((r) => r.id !== open.rule?.id)} profiles={profiles} names={names} onSave={(rule) => store(rule, open)} onClose={() => setOpen(null)} />}
    </Card>
  );
}

const CHECKS: [DlpRule['check'][number], string][] = [['REQUEST', 'Prompts'], ['RESPONSE', 'Answers']];

function RuleDialog({ rule, fixed, others, profiles, names, onSave, onClose }: { rule?: DlpRule; /** The older form has no name and always looks at both. */ fixed: boolean; others: DlpRule[]; profiles: ReturnType<typeof useResource>['query']; names: Record<string, string>; onSave: (rule: DlpRule) => Promise<unknown>; onClose: () => void }) {
  const [form, setForm] = useState<DlpRule>(rule ?? { id: '', enabled: true, action: 'FLAG', check: ['REQUEST'], profiles: [] });
  const set = (change: Partial<DlpRule>) => setForm({ ...form, ...change });
  const flip = <T,>(list: T[], id: T) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  // A profile that is not in the list any more still shows, so that it can be taken out.
  const choices = [...Object.entries(names), ...(rule?.profiles ?? []).filter((id) => !names[id]).map((id) => [id, id])].sort((a, b) => a[1].localeCompare(b[1]));
  const submit = async () => {
    const next = { ...form, id: form.id.trim() }, problem = dlpProblem(next, others);
    if (problem) throw new Error(problem);
    return onSave(next);
  };
  return (
    <SaveDialog title={rule ? (fixed ? 'Sensitive data' : `Rule ${rule.id}`) : 'Add rule'} action={rule ? 'Save' : 'Add rule'} onSave={submit} onClose={onClose}>
      {!rule && <Field label="Name"><input value={form.id} spellCheck={false} placeholder="card-numbers" onChange={(e) => set({ id: e.target.value })} /></Field>}
      <div className="field" role="group" aria-label="Look for">
        <span>Look for</span>
        {profiles.isPending ? <span className="hint" role="status">Loading</span> : choices.length > 0 ? <div className="checks">{choices.map(([id, name]) => <label key={id}><input type="checkbox" checked={form.profiles.includes(id)} onChange={() => set({ profiles: flip(form.profiles, id) })} /> {name}</label>)}</div>
          : !profiles.error && <span className="hint">There is no profile yet. <button type="button" className="link go" onClick={() => go('dlp', 'profiles')}>Create one</button></span>}
        {profiles.error ? <span className="hint" role="alert">The profiles could not be loaded. {explain(profiles.error, dlpProfiles.needs)}</span> : <span className="hint">Each is a profile of Data loss prevention.</span>}
      </div>
      {!fixed && <div className="field" role="group" aria-label="Where"><span>Where</span><div className="row wrap">{CHECKS.map(([id, label]) => <label key={id} className="check"><input type="checkbox" checked={form.check.includes(id)} onChange={() => set({ check: CHECKS.map(([c]) => c).filter((c) => (c === id ? !form.check.includes(c) : form.check.includes(c))) })} /> {label}</label>)}</div>{form.check.includes('RESPONSE') && <span className="hint">Apps that read answers word by word then wait until the whole answer is there.</span>}</div>}
      <Field label="What happens" hint={form.action === 'BLOCK' ? 'The app gets an error with status 400.' : 'The text gets through, and the logs say what was found.'}><select value={form.action} onChange={(e) => set({ action: e.target.value as Verdict })}><option value="FLAG">Mark it in the logs</option><option value="BLOCK">Block it</option></select></Field>
    </SaveDialog>
  );
}
