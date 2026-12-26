import { useQueries, useQueryClient } from '@tanstack/react-query';
import { ArrowUpToLine, ChevronLeft, Pencil, Plus, RotateCcw, ShieldCheck, Trash2, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { ACTIONS, exceptions, managed, MANAGED } from '../data/phases';
import { call, useAction, useApi } from '../lib/api';
import { num } from '../lib/format';
import { changeAll, changeRule, changesOf, changeTag, LEVELS, MAIN, MANAGED_PHASE as PHASE, OWASP, OWASP_SCORE, paranoia, scoreOf, scoreRule, SCORES, setParanoia, skipText, stateOf, tagsOf, tooLate, type ManagedRule } from '../lib/managed-rules';
import type { Row } from '../lib/resource';
import { go, useRoute } from '../lib/route';
import { definition, everything, inWords, type Rule, type Ruleset } from '../lib/rules';
import { loadRuleset, rulesetKey, useRulesets } from '../lib/rulesets';
import type { RuleStart } from '../lib/rule-templates';
import type { Zone } from '../lib/types';
import { useMatches, type SecurityEvent } from '../lib/zone-events';
import { ask, Async, Badge, Button, Card, Empty, Field, IconButton, SearchBox, Switch } from '../ui/kit';
import { addRule, currentRule, loadRules, replaceRule, RuleEditor, useRules } from '../ui/rule-editor';
import { ROWS, type RowsProps } from '../ui/rule-lists';
import { toast } from '../ui/toast';
import './domain.css';
import './rules.css';

const NEEDS = 'Zone WAF', keyOf = (zone: Zone) => ['rules', zone.id, PHASE];
const ABOUT: Record<string, string> = {
  [MAIN]: 'Stops known attacks, and new ones soon after somebody finds them. It works without any setup.',
  [OWASP]: 'Gives points for everything in a request that looks odd, and acts from a certain sum. It finds more, but also stops real visitors more often.',
  c2e184081120413c86c3ab7e14069605: 'Compares sign-ins with stolen passwords. Cloudflare recommends the check for leaked passwords instead.',
  '77454fe2d30c4220b5701f6fdfb893ba': 'A small set against the most widespread attacks. The Cloudflare Managed Ruleset has all of it.',
};
const nameOf = (set: Ruleset) => set.name ?? MANAGED[set.id] ?? set.id;
const runs = (rules: Rule[] | undefined, id: string) => rules?.find((r) => r.action === 'execute' && r.action_parameters?.id === id);
const useRuleset = (zone: Zone, id: string) => useApi(rulesetKey(zone, id), () => loadRuleset(zone, id));
/** Actions that a rule of Cloudflare can have here. */
const CHOICES = ['managed_challenge', 'block', 'js_challenge', 'challenge', 'log'].map((id): [string, string] => [id, id === 'log' ? 'Log only' : ACTIONS[id]]);
const actionOf = (id: string) => (id === 'score' ? 'Adds points' : ACTIONS[id] ?? id.replace(/_/g, ' '));

/** Changes how a ruleset runs, starting from what is at Cloudflare now, so that all other choices stay. */
async function changeRun(zone: Zone, id: string, change: (params: Row) => Row) {
  const set = await loadRules(zone.id, PHASE), now = runs(set?.rules, id);
  if (!now) throw new Error('This ruleset does not run on this domain. If your account runs it for all domains, change it there.');
  const { path } = await currentRule(zone.id, PHASE, now), next = { ...definition(now), action_parameters: change(now.action_parameters) };
  if (JSON.stringify(next) !== JSON.stringify(definition(now))) await call({ method: 'PATCH', path, body: next });
}
async function turnOn(zone: Zone, set: Ruleset) {
  let action_parameters: Row = { id: set.id };
  // Without a choice, OWASP would start with its strictest level.
  if (set.id === OWASP) action_parameters = setParanoia(action_parameters, (await loadRuleset(zone, set.id)).rules ?? [], 1);
  return addRule(zone.id, PHASE, { action: 'execute', action_parameters, expression: 'true', description: `Execute the ${nameOf(set)}`, enabled: true });
}

export function ManagedRules({ zone }: { zone: Zone }) {
  const open = useRoute()[4], rules = useRules(zone, PHASE), sets = useRulesets(zone);
  const available = (sets.data ?? []).filter((r) => r.kind === 'managed' && r.phase === PHASE), list = rules.data?.rules ?? [];
  if (sets.data && !available.length && rules.data !== undefined && !list.length) {
    return <Card title="Managed rules"><Empty title="No managed rulesets to choose from">On the Free plan, Cloudflare runs its free managed rules by itself. The other rulesets need a paid plan.</Empty></Card>;
  }
  return (
    <Async query={sets.data ? rules : sets} needs={NEEDS}>
      {() => {
        // Rulesets that run stay in the list, also if Cloudflare no longer offers them.
        const running = list.filter((r) => r.action === 'execute' && !available.some((s) => s.id === r.action_parameters?.id)).map((r): Ruleset => ({ id: r.action_parameters?.id, kind: 'managed' }));
        const all = [...available, ...running].sort((a, b) => Number(b.id === MAIN) - Number(a.id === MAIN)), one = all.find((s) => s.id === open);
        if (one) return <RulesetPage key={one.id} zone={zone} set={one} run={runs(list, one.id)} />;
        return (
          <div className="stack">
            <Rulesets zone={zone} sets={all} rules={list} />
            <Exceptions zone={zone} sets={all} rules={list} />
          </div>
        );
      }}
    </Async>
  );
}

/* ---------- The rulesets ---------- */

function useSwitch(zone: Zone) {
  const save = useAction(async ({ set, run, on }: { set: Ruleset; run?: Rule; on: boolean }) => {
    if (!run) return turnOn(zone, set);
    const { path, now } = await currentRule(zone.id, PHASE, run);
    return call({ method: 'PATCH', path, body: { ...definition(now), enabled: on } });
  }, { success: ({ set, on }) => `${nameOf(set)} is ${on ? 'on' : 'off'}`, refresh: [keyOf(zone), ['rulesets', zone.id]], needs: NEEDS });
  const change = async (set: Ruleset, run: Rule | undefined, on: boolean) => {
    const yes = !on ? await ask({ title: `Turn off the ${nameOf(set)}?`, body: 'Attacks that it stops then reach your server. What you changed in it stays here, so that you can turn it on again.', action: 'Turn off' })
      : set.id !== OWASP || !!run || await ask({ title: 'Turn on the OWASP rules?', body: 'They can also stop real visitors. They start with the least strict level. Look at the security events in the next days, and turn single rules off if they are in the way.', action: 'Turn on', safe: true });
    if (yes) save.mutate({ set, run, on });
  };
  return { busy: save.isPending, change };
}

function Rulesets({ zone, sets, rules }: { zone: Zone; sets: Ruleset[]; rules: Rule[] }) {
  const { busy, change } = useSwitch(zone), matches = useMatches(zone, rules.filter((r) => r.action === 'execute'), true);
  return (
    <Card title="Managed rules">
      {sets.map((set) => {
        const run = runs(rules, set.id), on = !!run && run.enabled !== false, count = run && matches?.[run.id], changes = changesOf(run?.action_parameters);
        return (
          <div className="setting" key={set.id}>
            <div className="grow">
              <h3><button type="button" className="link" onClick={() => go('zones', zone.id, 'security', 'managed', set.id)}>{nameOf(set)}</button></h3>
              <p>{ABOUT[set.id] ?? 'Rules that Cloudflare writes and updates.'}</p>
              {on && <p className="why">{[count !== undefined && `${num(count)} ${count === 1 ? 'event' : 'events'} in 24 hours`, !everything(run.expression) && 'only for some requests', changes].filter(Boolean).join(', ')}</p>}
            </div>
            <Button onClick={() => go('zones', zone.id, 'security', 'managed', set.id)}>Show rules</Button>
            <Switch label={nameOf(set)} checked={on} disabled={busy} onChange={(next) => change(set, run, next)} />
          </div>
        );
      })}
    </Card>
  );
}

/* ---------- One ruleset ---------- */

type Save = (change: (params: Row) => Row, text: string) => void;

function RulesetPage({ zone, set, run }: { zone: Zone; set: Ruleset; run?: Rule }) {
  const client = useQueryClient(), query = useRuleset(zone, set.id), { busy: switching, change } = useSwitch(zone);
  /** The rule as it was when its form opened. */
  const [editing, setEditing] = useState<Rule>();
  const save = useAction(({ change }: { change: (params: Row) => Row; text: string }) => changeRun(zone, set.id, change), { success: (v) => v.text, refresh: [keyOf(zone)], needs: NEEDS });
  const remove = useAction(async () => call({ method: 'DELETE', path: (await currentRule(zone.id, PHASE, run!)).path }), { success: `${nameOf(set)} no longer runs`, refresh: [keyOf(zone)], onDone: () => go('zones', zone.id, 'security', 'managed'), needs: NEEDS });
  const on = !!run && run.enabled !== false, busy = switching || save.isPending || remove.isPending, params = run?.action_parameters, put: Save = (how, text) => save.mutate({ change: how, text });
  const phase = useMemo(() => { const p = managed([[set.id, nameOf(set)]]); return { ...p, fields: p.fields.slice(1) }; }, [set.id]);
  return (
    <div className="stack">
      <button type="button" className="link go snippet-back" onClick={() => go('zones', zone.id, 'security', 'managed')}><ChevronLeft size={14} /> All managed rules</button>
      <Card title={<><h2>{nameOf(set)}</h2>{!run && <Badge status="off" label="Not used" />}</>} actions={run && <Button kind="danger" disabled={busy} onClick={async () => {
        if (await ask({ title: `Remove the ${nameOf(set)}?`, body: 'Attacks that it stops then reach your server, and everything that you changed in it is lost. To pause it, turn it off instead.', action: 'Remove ruleset' })) remove.mutate();
      }}><Trash2 size={14} /> Remove</Button>}>
        <div className="setting">
          <div className="grow"><h3>On</h3><p>{ABOUT[set.id] ?? 'Rules that Cloudflare writes and updates.'}</p></div>
          <Switch label={nameOf(set)} checked={on} disabled={busy} onChange={(next) => change(set, run, next)} />
        </div>
        {run && (
          <>
            <div className="setting">
              <div className="grow"><h3>Runs for</h3><p className={`break ${inWords(run.expression) ? '' : 'mono'}`}>{inWords(run.expression) ?? run.expression}</p></div>
              <Button disabled={busy} onClick={() => setEditing(run)}><Pencil size={14} /> Change</Button>
            </div>
            {query.data?.rules && (set.id === OWASP ? <Points rules={query.data.rules} params={params!} busy={busy} save={put} /> : <ForAll params={params!} busy={busy} save={put} />)}
          </>
        )}
      </Card>
      <Async query={query} rows={8} needs={NEEDS}>{(data) => <RuleTable rules={data.rules ?? []} params={params} owasp={set.id === OWASP} busy={busy} save={put} />}</Async>
      {editing && run && (
        <RuleEditor
          phase={phase} rule={editing} onClose={() => setEditing(undefined)} check={(body) => replaceRule(zone.id, PHASE, editing, body, 'check')}
          save={async (body) => { await replaceRule(zone.id, PHASE, editing, body); toast.ok('Ruleset saved'); setEditing(undefined); await client.invalidateQueries({ queryKey: keyOf(zone) }); }}
        />
      )}
    </div>
  );
}

/** Nothing is stopped any more, so this is asked first. */
const askLog = (what: string) => ask({ title: `Only log ${what}?`, body: 'The requests are listed under Events, but nothing is stopped. That is good for trying out, not for protection.', action: 'Only log' });
const DEFAULT = 'What Cloudflare chose';

function ForAll({ params, busy, save }: { params: Row; busy: boolean; save: Save }) {
  const value = params.overrides?.action ?? '';
  return (
    <div className="setting">
      <div className="grow"><h3>Action for all rules</h3><p>A choice for a single rule or a tag below wins over this one.</p></div>
      <select aria-label="Action for all rules" value={value} disabled={busy} onChange={async (e) => { const next = e.target.value; if (next !== 'log' || await askLog('all attacks')) save((p) => changeAll(p, { action: next || undefined }), 'Action for all rules saved'); }}>
        <option value="">{DEFAULT} for each rule</option>
        {CHOICES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </select>
    </div>
  );
}

const LEVEL_TEXT = ['', '1, few false alarms', '2', '3', '4, very strict'];
function Points({ rules, params, busy, save }: { rules: ManagedRule[]; params: Row; busy: boolean; save: Save }) {
  const level = paranoia(rules, params), last = scoreRule(rules), points = last && scoreOf(last, params), action = last && stateOf(last, params).action;
  return (
    <>
      {level !== null && (
        <div className="setting">
          <div className="grow"><h3>Level</h3><p>How many rules look at a request. Each level adds stricter rules, and stops more real visitors. Also called paranoia level.</p></div>
          <select aria-label="Level" value={level} disabled={busy} onChange={(e) => { const next = Number(e.target.value); save((p) => setParanoia(p, rules, next), `Level ${next} saved`); }}>
            {!level && <option value={0}>All off</option>}
            {LEVELS.map((l) => <option key={l} value={l}>{LEVEL_TEXT[l]}</option>)}
          </select>
        </div>
      )}
      {last && (
        <>
          <div className="setting">
            <div className="grow"><h3>Sensitivity</h3><p>With how many points something happens. Uploads of files often reach 25 points.</p></div>
            <select aria-label="Sensitivity" value={points} disabled={busy} onChange={(e) => { const next = Number(e.target.value); save((p) => changeRule(p, last.id, { score_threshold: next === last.score_threshold ? undefined : next }), 'Sensitivity saved'); }}>
              {!SCORES.some(([n]) => n === points) && <option value={points}>From {points} points</option>}
              {SCORES.map(([n, label]) => <option key={n} value={n}>{label}</option>)}
            </select>
          </div>
          <div className="setting">
            <div className="grow"><h3>What happens then</h3><p>With a managed challenge, a real visitor can still go on.</p></div>
            <select aria-label="What happens then" value={action} disabled={busy} onChange={async (e) => { const next = e.target.value; if (next !== 'log' || await askLog('these requests')) save((p) => changeRule(p, last.id, { action: next === last.action ? undefined : next }), 'Action saved'); }}>
              {!CHOICES.some(([id]) => id === action) && <option value={action}>{actionOf(action!)}</option>}
              {CHOICES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </div>
        </>
      )}
    </>
  );
}

const PAGE = 50;
type Show = 'all' | 'changed' | 'off';

function RuleTable({ rules, params, owasp, busy, save }: { rules: ManagedRule[]; params?: Row; owasp: boolean; busy: boolean; save: Save }) {
  const [text, setText] = useState(''), [tag, setTag] = useState(''), [show, setShow] = useState<Show>('all'), [limit, setLimit] = useState(PAGE);
  const tags = useMemo(() => tagsOf(rules), [rules]), states = useMemo(() => new Map(rules.map((r) => [r.id, stateOf(r, params)])), [rules, params]);
  const words = text.toLowerCase().trim(), found = rules.filter((r) => {
    const s = states.get(r.id)!;
    return (!tag || r.categories?.includes(tag)) && (show === 'all' || (show === 'off' ? !s.enabled : s.by === 'rule' || s.by === 'tag')) && (!words || `${r.description ?? ''} ${r.id} ${r.categories?.join(' ') ?? ''}`.toLowerCase().includes(words));
  });
  const clear = () => setLimit(PAGE), locked = !params || busy;
  const turn = async (r: ManagedRule, on: boolean) => {
    const name = r.description || 'this rule';
    if (!on && !(await ask({ title: 'Turn this rule off?', body: <><strong className="break">{name}</strong><p style={{ marginTop: 10 }}>{r.id === OWASP_SCORE ? 'Without it, the OWASP rules only count points, and nothing is stopped any more.' : 'Requests that only this rule finds then reach your server. To let only some requests through, add an exception instead.'}</p></>, action: 'Turn rule off' }))) return;
    save((p) => changeRule(p, r.id, { enabled: on === (stateOf(r, changeRule(p, r.id, { enabled: undefined })).enabled) ? undefined : on }), on ? 'Rule is on' : 'Rule is off');
  };
  return (
    <Card title={<><h2>Rules</h2><span className="count">{num(found.length)}</span></>} actions={(
      <>
        <SearchBox value={text} onChange={(v) => { setText(v); clear(); }} placeholder="Search by name or ID" />
        <select aria-label="Tag" className="managed-tag" value={tag} onChange={(e) => { setTag(e.target.value); clear(); }}><option value="">All tags</option>{tags.map(([t, n]) => <option key={t} value={t}>{t} ({n})</option>)}</select>
        <select aria-label="Which rules" value={show} onChange={(e) => { setShow(e.target.value as Show); clear(); }}><option value="all">All rules</option><option value="changed">Changed here</option><option value="off">Turned off</option></select>
      </>
    )}>
      {!params && <div className="note-box rule-note"><ShieldCheck size={17} /><span>Turn the ruleset on to change its rules.</span></div>}
      {tag && params && <TagBar tag={tag} count={tags.find(([t]) => t === tag)?.[1] ?? 0} params={params} owasp={owasp} busy={busy} save={save} />}
      {!found.length ? <Empty title={show === 'changed' && !words && !tag ? 'Nothing was changed' : 'No rule matches'}>{show === 'changed' && !words && !tag ? 'All rules work as Cloudflare chose.' : 'Change the search to see other rules.'}</Empty> : (
        <div className="table-wrap">
          <table className="rule-table managed-table">
            <thead><tr><th>Rule</th><th>Action</th><th>On</th><th><span className="sr">Change</span></th></tr></thead>
            <tbody>
              {found.slice(0, limit).map((r) => {
                const s = states.get(r.id)!, name = r.description || r.id, own = params?.overrides?.rules?.find((x: Row) => x.id === r.id);
                return (
                  <tr key={r.id} data-off={!s.enabled || undefined}>
                    <td>
                      <div className="break">{name}</div>
                      <div className="managed-tags">{r.categories?.map((c) => <button key={c} type="button" className="tag plain" title={`Show all rules with the tag ${c}`} onClick={() => { setTag(c); clear(); }}>{c}</button>)}{s.by === 'tag' && <span className="small muted">Changed by the tag {s.tag}</span>}{s.by === 'all' && <span className="small muted">Changed for all rules</span>}</div>
                    </td>
                    <td>{owasp ? <span className="muted">{actionOf(s.action)}</span> : (
                      <select aria-label={`Action of ${name}`} value={own?.action ?? ''} disabled={locked} onChange={async (e) => { const next = e.target.value; if (next !== 'log' || await askLog('what this rule finds')) save((p) => changeRule(p, r.id, { action: next || undefined }), 'Action saved'); }}>
                        <option value="">{actionOf(own ? stateOf(r, changeRule(params!, r.id, { action: undefined })).action : s.action)}, as given</option>
                        {CHOICES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                      </select>
                    )}</td>
                    <td><Switch label={name} checked={s.enabled} disabled={locked} onChange={(next) => turn(r, next)} /></td>
                    <td className="end">{own && <IconButton label={`Undo the changes of ${name}`} title="Back to what Cloudflare chose" disabled={locked} onClick={() => save((p) => changeRule(p, r.id, { action: undefined, enabled: undefined, score_threshold: undefined }), 'Rule works as Cloudflare chose')}><RotateCcw size={14} /></IconButton>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {found.length > limit && <div className="table-foot"><span>{num(limit)} of {num(found.length)} rules</span><Button onClick={() => setLimit(limit + PAGE)}>Show more</Button></div>}
    </Card>
  );
}

/** What is chosen for a tag also counts for rules that Cloudflare adds to it later. */
function TagBar({ tag, count, params, owasp, busy, save }: { tag: string; count: number; params: Row; owasp: boolean; busy: boolean; save: Save }) {
  const own = params.overrides?.categories?.findLast((c: Row) => c.category === tag) as Row | undefined, all = `${num(count)} ${count === 1 ? 'rule' : 'rules'} with the tag ${tag}`;
  const put = (wish: { action?: string; enabled?: boolean }, text: string) => save((p) => changeTag(p, tag, wish), text);
  return (
    <div className="note-box rule-note managed-bar">
      <span className="grow">All {all}, and new ones that Cloudflare adds</span>
      {!owasp && (
        <select aria-label={`Action for the tag ${tag}`} value={own?.action ?? ''} disabled={busy} onChange={async (e) => { const next = e.target.value; if (next !== 'log' || await askLog(`what the ${all} find`)) put({ action: next || undefined }, 'Action for the tag saved'); }}>
          <option value="">{DEFAULT}</option>
          {CHOICES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      )}
      <select aria-label={`State of the tag ${tag}`} value={own?.enabled === undefined ? '' : String(own.enabled)} disabled={busy} onChange={async (e) => {
        const next = e.target.value;
        if (next !== 'false' || await ask({ title: `Turn off ${all}?`, body: 'Attacks that only these rules find then reach your server. Rules that you turned on one by one stay on.', action: 'Turn rules off' })) put({ enabled: next ? next === 'true' : undefined }, 'State of the tag saved');
      }}>
        <option value="">On or off as given</option><option value="true">All on</option><option value="false">All off</option>
      </select>
    </div>
  );
}

/* ---------- Exceptions ---------- */

/** The names of rules that exceptions point to. Their rulesets are large, so only those are loaded. */
function useRuleNames(zone: Zone, sets: Ruleset[], ids: string[]): Record<string, string> {
  const found = useQueries({ queries: ids.map((id) => ({ queryKey: rulesetKey(zone, id), queryFn: () => loadRuleset(zone, id) })) });
  return Object.fromEntries([...Object.entries(MANAGED), ...sets.map((s) => [s.id, nameOf(s)]), ...found.flatMap((q) => (q.data?.rules ?? []).map((r) => [r.id, r.description || r.id]))]);
}

/** The window for an exception, with a search for single rules. */
function ExceptionDialog({ zone, sets, rule, start, onClose }: { zone: Zone; sets: Ruleset[]; rule?: Rule; start?: RuleStart; onClose: () => void }) {
  const client = useQueryClient(), ids = sets.map((s) => s.id).join();
  const phase = useMemo(() => exceptions(sets.map((s) => [s.id, nameOf(s)])), [ids]);
  const inputs = useMemo(() => ({ ...ROWS, chosen: (props: RowsProps) => <RulePicker {...props} zone={zone} sets={sets} /> }), [zone.id, ids]);
  const send = (body: Row, only?: 'check') => (rule ? replaceRule(zone.id, PHASE, rule, body, only) : addRule(zone.id, PHASE, body, { first: true, only }));
  return (
    <RuleEditor
      phase={phase} rule={rule} start={start} inputs={inputs} onClose={onClose} check={(body) => send(body, 'check')}
      note={rule ? undefined : 'Describe the requests as closely as you can. Whatever matches is no longer protected by these rules.'}
      save={async (body) => { await send(body); toast.ok(rule ? 'Exception saved' : 'Exception added'); onClose(); await client.invalidateQueries({ queryKey: keyOf(zone) }); }}
    />
  );
}

function RulePicker({ zone, sets, value, onChange }: RowsProps & { zone: Zone; sets: Ruleset[] }) {
  const chosen = String(value ?? '').split('\n').filter(Boolean);
  const [set, setSet] = useState(chosen[0]?.split('/')[0] ?? sets[0]?.id ?? ''), [text, setText] = useState('');
  const query = useRuleset(zone, set), names = useRuleNames(zone, sets, [...new Set(chosen.map((c) => c.split('/')[0]))]);
  const words = text.toLowerCase().trim(), found = words ? (query.data?.rules ?? []).filter((r) => !chosen.includes(`${set}/${r.id}`) && `${r.description ?? ''} ${r.id} ${r.categories?.join(' ') ?? ''}`.toLowerCase().includes(words)) : [];
  return (
    <div className="wide managed-pick">
      {chosen.length > 0 && <div className="rule-values">{chosen.map((c) => { const name = names[c.split('/')[1]] ?? c.split('/')[1]; return <span key={c} className="rule-value"><span className="break">{name}</span><button type="button" aria-label={`Do not skip ${name}`} onClick={() => onChange(chosen.filter((x) => x !== c).join('\n'))}><X size={12} /></button></span>; })}</div>}
      <div className="rule-fields">
        <Field label="Ruleset"><select value={set} onChange={(e) => setSet(e.target.value)}>{sets.map((s) => <option key={s.id} value={s.id}>{nameOf(s)}</option>)}</select></Field>
        <Field label="Find a rule" hint="The security events name the rule that stopped a request."><input type="search" value={text} placeholder="Name, ID or tag" spellCheck={false} onChange={(e) => setText(e.target.value)} /></Field>
      </div>
      {words && (
        <div className="managed-found" role="group" aria-label="Rules found">
          {query.error ? <p className="small">{query.error.message}</p> : !query.data ? <p className="small muted">Loading the rules</p> : !found.length ? <p className="small muted">No rule matches.</p>
            : found.slice(0, 6).map((r) => <button key={r.id} type="button" onClick={() => { onChange([...chosen, `${set}/${r.id}`].join('\n')); setText(''); }}><Plus size={13} /> <span className="break">{r.description || r.id}</span></button>)}
          {found.length > 6 && <p className="small muted">and {num(found.length - 6)} more. Type more letters.</p>}
        </div>
      )}
    </div>
  );
}

function Exceptions({ zone, sets, rules }: { zone: Zone; sets: Ruleset[]; rules: Rule[] }) {
  const list = rules.filter((r) => r.action === 'skip'), [editing, setEditing] = useState<Rule | 'new' | null>(null);
  const names = useRuleNames(zone, sets, [...new Set(list.flatMap((r) => Object.keys(r.action_parameters?.rules ?? {})))]);
  const options = { refresh: [keyOf(zone)], needs: NEEDS };
  const toggle = useAction(async ({ rule, on }: { rule: Rule; on: boolean }) => { const { path, now } = await currentRule(zone.id, PHASE, rule); return call({ method: 'PATCH', path, body: { ...definition(now), enabled: on } }); }, { ...options, success: ({ on }) => `Exception is ${on ? 'on' : 'off'}` });
  const lift = useAction(async (rule: Rule) => call({ method: 'PATCH', path: (await currentRule(zone.id, PHASE, rule)).path, body: { position: { before: '' } } }), { ...options, success: 'Exception moved to the top' });
  const remove = useAction(async (rule: Rule) => call({ method: 'DELETE', path: (await currentRule(zone.id, PHASE, rule)).path }), { ...options, success: 'Exception deleted' });
  const busy = toggle.isPending || lift.isPending || remove.isPending, add = <Button onClick={() => setEditing('new')}><Plus size={15} /> Add exception</Button>;
  return (
    <Card title={<><h2>Exceptions</h2>{list.length > 0 && <span className="count">{num(list.length)}</span>}</>} actions={list.length > 0 && add}>
      {!list.length ? <Empty title="No exceptions" action={add}>If a managed rule stops something harmless, let these requests through here. The other rules keep checking them.</Empty> : (
        <div className="table-wrap">
          <table className="rule-table exceptions">
            <thead><tr><th>Exception</th><th>Skips</th><th>On</th><th><span className="sr">Change</span></th></tr></thead>
            <tbody>
              {list.map((rule) => {
                const name = rule.description || 'Unnamed exception', words = inWords(rule.expression), late = tooLate(rules, rule);
                return (
                  <tr key={rule.id} data-off={rule.enabled === false || undefined}>
                    <td>
                      <button type="button" className="link break" onClick={() => setEditing(rule)}>{name}</button>
                      <div className={`rule-when small muted ${words ? '' : 'mono'}`} title={rule.expression}>{words ?? rule.expression}</div>
                      {late && <div className="small rule-late">It comes after a ruleset that it is about, so it does nothing there.</div>}
                    </td>
                    <td className="break">{skipText(rule, names)}</td>
                    <td><Switch label={name} checked={rule.enabled !== false} disabled={busy} onChange={(on) => toggle.mutate({ rule, on })} /></td>
                    <td className="end">
                      {late && <IconButton label={`Move ${name} to the top`} disabled={busy} onClick={() => lift.mutate(rule)}><ArrowUpToLine size={15} /></IconButton>}
                      <IconButton label={`Edit ${name}`} onClick={() => setEditing(rule)}><Pencil size={15} /></IconButton>
                      <IconButton label={`Delete ${name}`} danger disabled={busy} onClick={async () => { if (await ask({ title: `Delete ${name}?`, body: 'The managed rules check these requests again, and can stop them.', action: 'Delete exception' })) remove.mutate(rule); }}><Trash2 size={15} /></IconButton>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {editing && <ExceptionDialog zone={zone} sets={sets} rule={editing === 'new' ? undefined : editing} onClose={() => setEditing(null)} />}
    </Card>
  );
}

/* ---------- From a security event ---------- */

/** What somebody can do right away if a managed rule stopped the wrong request. */
export function EventFix({ zone, event: e }: { zone: Zone; event: SecurityEvent }) {
  const rules = useRules(zone, PHASE), sets = useRulesets(zone), [open, setOpen] = useState(false), set = e.rulesetId ?? '';
  const off = useAction(() => changeRun(zone, set, (p) => changeRule(p, e.ruleId, { enabled: false })), { success: 'Rule is off', refresh: [keyOf(zone)], needs: NEEDS });
  if (!runs(rules.data?.rules, set)) return null;
  if (e.ruleId === OWASP_SCORE) return <button type="button" className="link small" onClick={() => go('zones', zone.id, 'security', 'managed', OWASP)}>Adjust the OWASP rules</button>;
  return (
    <>
      <button type="button" className="link small" onClick={() => setOpen(true)}>Add an exception</button>
      <button type="button" className="link small" disabled={off.isPending} onClick={async () => {
        if (await ask({ title: 'Turn this rule off?', body: `${e.description?.trim() || 'The rule'} then lets all requests to ${zone.name} pass. To let only some of them through, add an exception instead.`, action: 'Turn rule off' })) off.mutate();
      }}>Turn this rule off</button>
      {open && (
        <ExceptionDialog
          zone={zone} sets={(sets.data ?? []).filter((r) => r.kind === 'managed' && r.phase === PHASE)} onClose={() => setOpen(false)}
          start={{ name: `Exception for ${e.clientRequestPath}`.slice(0, 200), groups: [[{ field: 'http.host', op: 'eq', values: [e.clientRequestHTTPHost] }, { field: 'http.request.uri.path', op: 'eq', values: [e.clientRequestPath] }]], form: { what: 'rules', chosen: `${set}/${e.ruleId}` } }}
        />
      )}
    </>
  );
}
