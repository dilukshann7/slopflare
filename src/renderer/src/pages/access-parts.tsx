import { CircleAlert, FlaskConical, Plus, TriangleAlert, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { SECTIONS } from '../data/resources';
import { AUTHENTICATORS, DECISIONS, decisionName, demands, extras, first, inForce, linesProblem, loginName, MFA_TIMES, newLine, notesOf, offered, phrases, ruleBody, RULES, saysPolicy, saysState, saysWho, sessionChoice, sessionChoices, sourcesOf, SSH_AUTHENTICATORS, stateOf, toLines, toRules, type Kind, type Line, type Names, type Note, type Policy, type Source } from '../lib/access-rules';
import { useAccount } from '../lib/account';
import { call, enc, get, useAction, useApi } from '../lib/api';
import { num, percent } from '../lib/format';
import { changedSince, type Row } from '../lib/resource';
import { go } from '../lib/route';
import { ask, Async, Badge, Button, Dialog, Empty, Field, FormError, IconButton, Segmented, Switch } from '../ui/kit';
import { useResource } from '../ui/resource';
import { allCountries } from '../ui/rule-editor';
import { usePolling } from './compute-parts';
import './rules.css';
import './access.css';

/** Permission groups, as Cloudflare names them. */
export const APPS_NEED = 'Access: Apps and Policies', GROUPS_NEED = 'Access: Organizations, Identity Providers, and Groups', TEST_NEED = 'Access: Policy Test';

const listOf = (page: string, id: string) => SECTIONS[page].find((d) => d.id === id)!;
export const LISTS = { apps: listOf('access', 'apps'), policies: listOf('access', 'policies'), groups: listOf('access', 'groups'), logins: listOf('access', 'login-methods'), tokens: listOf('access', 'service-tokens'), users: listOf('access', 'users'), checks: listOf('devices', 'posture'), lists: listOf('gateway', 'lists') };

/* ---------- Names ---------- */

const EVERY: Source[] = ['groups', 'logins', 'tokens', 'checks', 'lists', 'apps'];
/** Loads only the lists that are needed. A list that the token may not read leaves the IDs as they are. */
export function useNames(needed: Source[]): Names {
  // The order never changes, so this is always the same hook.
  const found = EVERY.map((s) => useResource(LISTS[s], undefined, needed.includes(s)).query);
  return useMemo(() => ({ ...Object.fromEntries(EVERY.map((s, i) => [s, found[i].data?.rows ?? (found[i].error ? null : undefined)])), cut: EVERY.filter((_, i) => found[i].data?.more) }), found.flatMap((q) => [q.data, q.error]));
}
export const useRuleNames = (rules: Row[]) => useNames(sourcesOf(rules));

/* ---------- In words ---------- */

export const Notes = ({ list }: { list: Note[] }) => <>{list.map((n) => <div key={n.text} className={n.level === 'bad' ? 'trust-warn bad' : 'trust-warn'}>{n.level === 'bad' ? <CircleAlert size={16} /> : <TriangleAlert size={16} />}<div>{n.text}</div></div>)}</>;
/** For a preview: a warning that stands there only for a moment is left out. */
export const settled = (list: Note[]) => list.filter((n) => !n.wait);
export const Extras = ({ policy }: { policy: Policy }) => { const list = extras(policy); return list.length ? <span className="ac-extras">{list.map((t) => <span key={t} className="tag plain">{t}</span>)}</span> : null; };

/** Who can open an application, one sentence for each policy, in the order in which Cloudflare looks at them. */
export function WhoGetsIn({ policies, names, bookmark, brief }: { policies: Policy[]; names: Names; /** A link in the app launcher. Without a policy, everybody sees it. */ bookmark?: boolean; /** The sentences stand somewhere else already. */ brief?: boolean }) {
  const state = stateOf(policies, names), [status, label, text] = saysState(policies, names), list = inForce(policies);
  if (bookmark && !policies.length) return <p className="ac-lead"><Badge status="active" label="For everybody" /> Everybody who can open your app launcher sees this link. The site behind it is not protected by Access.</p>;
  return (
    <div className="stack tight">
      <p className="ac-lead"><Badge status={status} label={label} /> {!bookmark || state === 'unknown' ? text : state === 'closed' ? 'Nobody sees this link.' : `${state === 'limited' ? 'Only the people below see this link.' : 'People whom nobody has chosen see this link too.'} The site behind it is not protected by Access.`}</p>
      {list.length > 0 && !brief && <ul className="ac-says">{list.map((p, i) => <li key={p.id ?? i}>{saysPolicy(p, names)}</li>)}</ul>}
      <Notes list={list.flatMap((p) => settled(notesOf(p, names)).filter((n) => n.level === 'bad')).filter((n, i, all) => all.findIndex((x) => x.text === n.text) === i)} />
    </div>
  );
}

/** The three parts of a policy or a group, to read. */
export function RuleParts({ item, names }: { item: Pick<Policy, 'include' | 'exclude' | 'require'>; names: Names }) {
  const part = (title: string, list: string[], empty?: string) => (list.length > 0 || empty) && <div><dt>{title}</dt><dd>{list.length ? <ul>{list.map((t) => <li key={t}>{first(t)}</li>)}</ul> : <span className="muted">{empty}</span>}</dd></div>;
  return <dl className="ac-parts">{part('One of these', phrases(item.include, names), 'Nobody')}{part('And all of these', demands(item.require, names).map((t) => `They must ${t}`))}{part('But not', phrases(item.exclude, names))}</dl>;
}

/* ---------- Building rules ---------- */

/** Several values in one field. Those that can be chosen come from a list, others are typed. */
function Chips({ label, values, options, placeholder, nameOf, onChange }: { label: string; values: string[]; options?: [string, string][]; placeholder?: string; nameOf: (value: string) => string; onChange: (values: string[]) => void }) {
  const [typed, setTyped] = useState('');
  const add = (text: string) => {
    const parts = options ? [text] : text.split(/[\s,;]+/).filter(Boolean);
    if (parts.length) onChange([...new Set([...values, ...parts])]);
    setTyped('');
  };
  const left = options?.filter(([id]) => !values.includes(id));
  return (
    <div className="rule-values">
      {values.map((v) => <span key={v} className="rule-value"><span className="break">{nameOf(v)}</span><button type="button" aria-label={`Remove ${nameOf(v)}`} onClick={() => onChange(values.filter((x) => x !== v))}><X size={12} /></button></span>)}
      {left ? (left.length > 0 && (
        <select aria-label={label} value="" onChange={(e) => add(e.target.value)}>
          <option value="">{values.length ? 'Add another' : 'Choose one'}</option>
          {left.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      )) : (
        <input
          aria-label={label} value={typed} placeholder={values.length ? 'Add another, then press Enter' : placeholder} spellCheck={false} autoComplete="off" onChange={(e) => setTyped(e.target.value)} onBlur={() => typed.trim() && add(typed)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && typed.trim()) { e.preventDefault(); add(typed); }
            if (e.key === 'Backspace' && !typed) onChange(values.slice(0, -1));
          }}
        />
      )}
    </div>
  );
}

function LineForm({ line, kinds, onChange, onRemove }: { line: Line; kinds: Kind[]; onChange: (line: Line) => void; onRemove: () => void }) {
  const kind = RULES.find((k) => k.id === line.kind);
  const names = useNames([...new Set(kind?.inputs.flatMap((i) => (i.from ? [i.from] : [])) ?? [])]);
  if (!kind) {
    return <div className="ac-line odd"><span>Another kind of rule</span><div className="small muted break">Slopflare does not know this rule and keeps it as it is: <span className="mono">{JSON.stringify(line.was[0])}</span></div><IconButton label="Take out this rule" onClick={onRemove}><X size={15} /></IconButton></div>;
  }
  const choices = (input: Kind['inputs'][number]): [string, string][] | undefined => {
    if (kind.id === 'geo') return allCountries();
    if (input.options) return input.options.map(([id, name]) => [id, name.charAt(0).toUpperCase() + name.slice(1)]);
    return input.from && (names[input.from] ?? []).filter((r) => !input.only || input.only(r)).map((r): [string, string] => [r.id, input.from === 'logins' ? loginName(r) : String(r.name || r.id)]);
  };
  const missing = kind.inputs.find((i) => i.from && names[i.from] && !choices(i)!.length), refused = kind.inputs.find((i) => i.from && names[i.from] === null);
  const set = (path: string, value: string) => onChange({ ...line, parts: { ...line.parts, [path]: value } });
  const sections = [...new Set(kinds.map((k) => k.section))];
  return (
    <div className="ac-line">
      <select aria-label="Kind of rule" value={kind.id} onChange={(e) => onChange({ ...newLine(e.target.value), key: line.key })}>
        {sections.map((s) => <optgroup key={s} label={s}>{kinds.filter((k) => k.section === s).map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}</optgroup>)}
      </select>
      <div className="stack ac-value">
        {kind.inputs.length === 1 ? (() => { const [input] = kind.inputs, options = choices(input); return <Chips key={kind.id} label={input.label} values={line.values} options={options} placeholder={input.placeholder && `${input.placeholder}, then press Enter`} nameOf={(v) => options?.find(([id]) => id === v)?.[1] ?? v} onChange={(values) => onChange({ ...line, values })} />; })()
          : kind.inputs.length > 1 ? (
            <div className="rule-fields">
              {kind.inputs.map((input) => {
                const options = choices(input), value = line.parts[input.path] ?? '';
                return <Field key={input.path} label={input.optional ? `${input.label} (optional)` : input.label}>{options ? <select value={value} onChange={(e) => set(input.path, e.target.value)}><option value="">Choose one</option>{value && !options.some(([id]) => id === value) && <option value={value}>{value}</option>}{options.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select> : <input value={value} placeholder={input.placeholder} spellCheck={false} autoComplete="off" onChange={(e) => set(input.path, e.target.value)} />}</Field>;
              })}
            </div>
          ) : <span className="ac-flag muted">{kind.id === 'everyone' ? 'Nothing to choose' : 'Needs no value'}</span>}
        {refused ? <span className="hint">Your API token may not read this list, so there is nothing to choose from.</span> : missing ? <span className="hint">There is nothing to choose yet. {kind.hint}</span> : kind.hint && <span className="hint">{kind.hint}</span>}
      </div>
      <IconButton label={`Take out this rule: ${kind.label}`} onClick={onRemove}><X size={15} /></IconButton>
    </div>
  );
}

export interface RuleLines { include: Line[]; require: Line[]; exclude: Line[] }
export const linesOf = (item?: Pick<Policy, 'include' | 'exclude' | 'require'>): RuleLines => ({ include: item ? toLines(item.include) : [newLine()], require: toLines(item?.require), exclude: toLines(item?.exclude) });
const rulesFrom = (l: RuleLines) => ({ include: toRules(l.include), require: toRules(l.require), exclude: toRules(l.exclude) });
const problemOf = (l: RuleLines) => (!l.include.length ? 'Say who this is about: add at least one rule under the first heading.' : linesProblem(l.include) ?? linesProblem(l.require) ?? linesProblem(l.exclude));

/** Who is meant. `decision` limits what can be chosen, and is missing for a group. */
export function RulesForm({ lines, decision, onChange }: { lines: RuleLines; decision?: string; onChange: (lines: RuleLines) => void }) {
  const kinds = offered(decision), blocks = decision === 'deny';
  const part = (id: keyof RuleLines, title: string, about: string, add: string) => {
    const list = lines[id], set = (next: Line[]) => onChange({ ...lines, [id]: next });
    return (
      <section className="rule-part" aria-label={title}>
        <div><h3>{title}</h3><p className="small muted">{about}</p></div>
        {list.map((line) => { const own = RULES.find((k) => k.id === line.kind); return <LineForm key={line.key} line={line} kinds={own && !kinds.includes(own) ? [...kinds, own] : kinds} onChange={(next) => set(list.map((l) => (l === line ? next : l)))} onRemove={() => set(list.filter((l) => l !== line))} />; })}
        <Button className="rule-add" onClick={() => set([...list, newLine(id === 'require' ? 'geo' : kinds[0].id)])}><Plus size={14} /> {add}</Button>
      </section>
    );
  };
  return (
    <>
      {part('include', decision === undefined ? 'Members' : blocks ? 'Who is blocked' : 'Who gets in', 'One of these is enough.', lines.include.length ? 'Or somebody else' : 'Choose who')}
      {part('require', 'Must also match', 'All of these have to be true, for everybody above.', 'Add a condition')}
      {part('exclude', 'Except', decision === undefined ? 'They are not in this group.' : blocks ? 'This policy does not block them.' : 'This policy does not let them in. Another policy still can.', 'Leave somebody out')}
    </>
  );
}

/* ---------- Trying a policy ---------- */

interface TestState { id: string; status: 'blocked' | 'processing' | 'exceeded time' | 'complete'; percent_users_processed?: number; total_users?: number; users_approved?: number; users_blocked?: number; users_errored?: number }
type Tested = 'success' | 'fail' | 'error';

/** Lets Cloudflare try policies with everybody who has signed in before. Nothing is saved. `of` changes with what is tested. */
export function PolicyTest({ policies, of }: { /** Shared policies by their ID, others as a whole. Throws an explanation. */ policies: () => (string | Row)[]; of: string }) {
  const account = useAccount(), base = `/accounts/${account.id}/access/policy-tests`;
  const [run, setRun] = useState<{ id: string; of: string } | null>(null), [show, setShow] = useState<Tested>('fail');
  const start = useAction(async () => {
    const { result } = await call<{ id?: string }>({ method: 'POST', path: base, body: { policies: policies() } });
    if (!result?.id) throw new Error('Cloudflare did not start the test. Try it again.');
    setRun({ id: result.id, of });
  }, { needs: TEST_NEED, inline: true });
  const query = useApi(['access-policy-test', account.id, run?.id], () => get<TestState>(`${base}/${enc(run!.id)}`), { enabled: !!run });
  const going = !!run && !query.error && (!query.data || query.data.status === 'processing'), t = query.data;
  usePolling(`policy-test/${run?.id}`, going && !!t, 1500, query.refetch);
  const over = !!t && t.status !== 'processing';
  const people = useApi(['access-policy-test-users', account.id, run?.id, show], () => get<{ id: string; email?: string; name?: string }[] | null>(`${base}/${enc(run!.id)}/users`, { status: show, per_page: 100 }), { enabled: over, keep: true });
  const box = useRef<HTMLDivElement>(null);
  // The answer comes below the button, where a window may have no room left.
  useEffect(() => { if (over) box.current?.scrollIntoView({ block: 'nearest' }); }, [over, people.data]);
  const shown = { success: t?.users_approved, fail: t?.users_blocked, error: t?.users_errored }[show] ?? 0;
  const button = <Button busy={start.isPending || going} onClick={() => start.mutate()}><FlaskConical size={14} /> {going ? 'Testing' : run ? 'Test again' : 'Test it'}</Button>;
  return (
    <div ref={box} className="stack tight">
      <div className="row between wrap"><p className="small muted ac-flex">Cloudflare tries it with everybody who has signed in before, on the device that they used last. Nothing changes for them.</p>{button}</div>
      <FormError error={start.error ?? query.error} attempt={start.submittedAt} />
      {going && <p className="small muted" role="status">{t?.percent_users_processed ? `${num(t.percent_users_processed)}% of the people are done.` : 'Cloudflare begins with the test.'}</p>}
      {over && t.status !== 'complete' && <div className="trust-warn"><TriangleAlert size={16} /><div>{t.status === 'blocked' ? 'Cloudflare does not run this test now. Another one may still be going.' : 'The test took too long and was ended. What is below covers only a part of the people.'}</div></div>}
      {over && run!.of !== of && <p className="small muted" role="status">You have changed the rules since this test.</p>}
      {over && (!t.total_users ? <p className="muted">Nobody has signed in to your applications yet, so there is nobody to test with.</p> : (
        <>
          <Segmented label="People" value={show} onChange={setShow} options={[['success', `Get in: ${num(t.users_approved)} (${percent(t.users_approved ?? 0, t.total_users)})`], ['fail', `Stay out: ${num(t.users_blocked)}`], ...(t.users_errored ? [['error', `Could not be tested: ${num(t.users_errored)}`] as [Tested, string]] : [])]} />
          {!shown ? <p className="muted">{show === 'fail' ? 'Nobody of these people stays out.' : 'Nobody gets in.'}</p> : (
            <Async query={people} rows={2} needs={TEST_NEED}>
              {(list) => <ul className="ac-people">{(list ?? []).map((p) => <li key={p.id}><b>{p.name || p.email}</b>{p.name && <span className="muted">{p.email}</span>}</li>)}{shown > (list?.length ?? 0) && <li className="muted">and {num(shown - (list?.length ?? 0))} more</li>}</ul>}
            </Async>
          )}
        </>
      ))}
    </div>
  );
}

/* ---------- The window for a policy ---------- */

const POLICY_CHOICES = [['', 'Same as the application'], ...sessionChoices(undefined)] as [string, string][];
const rowsOf = (text: string) => [...new Set(text.split(/[\s,;]+/).filter(Boolean))];
const CAPABILITIES: [string, string][] = [['shell', 'Open a shell'], ['exec', 'Run single commands, also rsync'], ['sftp', 'Copy files with SFTP'], ['local_port_forwarding', 'Forward ports through the server']];
type Mfa = 'same' | 'own' | 'off';

interface PolicyDialogProps {
  /** The ID of a policy that is there. Without it, a new one is made. */
  id?: string;
  /** The application that the policy belongs to, for one that no other application can use. */
  owner?: { id: string; name: string; servers: boolean };
  /** What else is loaded again. */
  refresh?: unknown[][];
  onSaved?: (id: string) => void;
  onClose: () => void;
}

/** Where a policy is, and what else belongs to one application only. */
const usePolicyPath = (owner: PolicyDialogProps['owner']) => { const base = `/accounts/${useAccount().id}/access`; return owner ? `${base}/apps/${enc(owner.id)}/policies` : `${base}/policies`; };
export const policyKey = (account: string, id?: string) => ['access-policy', account, ...(id ? [id] : [])];

/** Loads the policy by itself: the lists that it stands in may show less of it. */
export function PolicyDialog(props: PolicyDialogProps) {
  const account = useAccount(), path = usePolicyPath(props.owner);
  const query = useApi(policyKey(account.id, props.id), () => get<Policy>(`${path}/${enc(props.id!)}`), { enabled: !!props.id });
  if (!props.id) return <PolicyForm {...props} />;
  return query.data ? <PolicyForm {...props} policy={query.data} /> : <Dialog title="Edit policy" onClose={props.onClose}><Async query={query} rows={3} bare needs={APPS_NEED}>{() => null}</Async></Dialog>;
}

function PolicyForm({ policy: given, owner, refresh = [], onSaved, onClose }: PolicyDialogProps & { policy?: Policy }) {
  const account = useAccount(), { key } = useResource(LISTS.policies), apps = useResource(LISTS.apps);
  // As it was when the window opened. It may be loaded again meanwhile.
  const [policy] = useState(given), servers = !!owner?.servers, ssh = policy?.connection_rules?.ssh;
  const [name, setName] = useState(policy?.name ?? ''), [decision, setDecision] = useState(policy?.decision ?? 'allow'), [lines, setLines] = useState(() => linesOf(policy));
  const [session, setSession] = useState(() => sessionChoice(policy?.session_duration, POLICY_CHOICES)), [why, setWhy] = useState(!!policy?.purpose_justification_required), [prompt, setPrompt] = useState<string>(policy?.purpose_justification_prompt ?? '');
  const [group, ...others] = (policy?.approval_groups ?? []) as Row[], simple = !others.length && !group?.email_list_uuid;
  const [approval, setApproval] = useState(!!policy?.approval_required), [approvers, setApprovers] = useState((group?.email_addresses ?? []).join('\n')), [needed, setNeeded] = useState(String(group?.approvals_needed ?? 1));
  const [isolated, setIsolated] = useState(!!policy?.isolation_required), mfaWas = policy?.mfa_config as Row | undefined;
  const [mfa, setMfa] = useState<Mfa>(mfaWas?.mfa_disabled ? 'off' : mfaWas?.allowed_authenticators?.length ? 'own' : 'same'), [ways, setWays] = useState<string[]>(mfaWas?.allowed_authenticators ?? [(servers ? SSH_AUTHENTICATORS : AUTHENTICATORS)[0][0]]), [mfaTime, setMfaTime] = useState(() => sessionChoice(mfaWas?.session_duration, MFA_TIMES) || '24h');
  const [users, setUsers] = useState((ssh?.usernames ?? []).join('\n')), [alias, setAlias] = useState(!!ssh?.allow_email_alias), [can, setCan] = useState<string[]>(() => (ssh?.capabilities ? CAPABILITIES.map(([id]) => id).filter((id) => ssh.capabilities[id]) : ['shell', 'exec', 'sftp']));
  const [testing, setTesting] = useState(false), test = useRef<HTMLElement>(null), [wrong, setWrong] = useState<string | null>(null), [attempt, setAttempt] = useState(0);

  useEffect(() => { if (testing) test.current?.scrollIntoView({ block: 'nearest' }); }, [testing]);

  const rules = rulesFrom(lines), signsIn = decision === 'allow', factor = JSON.stringify([mfa, ways, mfaTime]), [oldFactor] = useState(factor), [oldSession] = useState(session);
  const flag = (name: string, on: boolean) => (on || policy?.[name] !== undefined ? { [name]: on } : {});
  /** What the form can change. Null takes something away. What only counts after a sign-in stays as it was under other decisions. */
  const change = (): Row => ({
    name: name.trim(), decision, ...rules, ...(session === oldSession ? {} : { session_duration: session || null }),
    ...(signsIn && !servers ? {
      ...flag('purpose_justification_required', why), ...(why ? { purpose_justification_prompt: prompt.trim() } : {}), ...flag('isolation_required', isolated),
      ...flag('approval_required', approval), ...(approval && simple ? { approval_groups: [{ ...group, email_addresses: rowsOf(approvers), approvals_needed: Number(needed) }] } : {}),
    } : {}),
    ...(signsIn && factor !== oldFactor ? { mfa_config: mfa === 'same' ? null : mfa === 'off' ? { mfa_disabled: true } : { allowed_authenticators: ways, session_duration: mfaTime } } : {}),
    ...(servers ? { connection_rules: { ...policy?.connection_rules, ssh: { ...ssh, usernames: rowsOf(users), allow_email_alias: alias, capabilities: Object.fromEntries(CAPABILITIES.map(([id]) => [id, can.includes(id)])) } } } : {}),
  });
  const draft = (): Policy => ruleBody(policy ?? {}, change()) as Policy;
  const problem = (): string | null => (!name.trim() ? 'Enter a name.' : problemOf(lines)
    ?? (signsIn && !servers && approval && simple && !rowsOf(approvers).length ? 'Enter the address of at least one person who can approve.' : null)
    ?? (signsIn && !servers && approval && simple && !(Number(needed) >= 1 && Number.isInteger(Number(needed)) && Number(needed) <= rowsOf(approvers).length) ? 'The number of approvals has to be between 1 and the number of people who can give one.' : null)
    ?? (signsIn && mfa === 'own' && !ways.length ? 'Choose at least one kind of second factor.' : null)
    ?? (servers && !rowsOf(users).length && !alias ? 'Enter at least one user name on the server, such as ubuntu.' : null) ?? (servers && !can.length ? 'Choose at least one thing that people may do on the server.' : null));

  const now = { ...policy, decision, ...rules } as Policy, names = useRuleNames([...rules.include, ...rules.require, ...rules.exclude]), notes = lines.include.length ? notesOf(now, names) : [];
  const list = usePolicyPath(owner), path = policy ? `${list}/${enc(policy.id!)}` : list;
  const save = useAction(async () => {
    if (policy) {
      const fresh = await get<Policy>(path);
      if (changedSince(policy, fresh, {}, { keep: ['name', 'decision', 'include', 'exclude', 'require', 'approval_groups', 'approval_required', 'connection_rules', 'isolation_required', 'mfa_config', 'purpose_justification_prompt', 'purpose_justification_required', 'session_duration'] })) throw new Error('This policy was changed elsewhere after you opened it, so nothing was saved. Close this window and open it again.');
      await call({ method: 'PUT', path, body: ruleBody(fresh, change()) });
      return onSaved?.(policy.id!);
    }
    const { result } = await call<Policy>({ method: 'POST', path, body: draft() });
    if (result?.id) onSaved?.(result.id);
  }, { success: policy ? 'Policy saved' : 'Policy added', refresh: [key, policyKey(account.id), apps.key, ...refresh], needs: APPS_NEED, inline: true, onDone: onClose });
  const submit = async () => {
    if (save.isPending) return;
    const text = problem();
    setAttempt((n) => n + 1);
    setWrong(text);
    if (text) return;
    const used = Number(policy?.app_count ?? 0), bad = notes.filter((n) => n.level === 'bad');
    const sure = !(bad.length || (policy && (used || owner))) || (await ask({
      title: policy ? `Save ${policy.name}?` : `Add ${name.trim()}?`, safe: !bad.length, action: policy ? 'Save policy' : 'Add policy',
      body: <div className="stack tight"><p>{saysPolicy(now, names)}</p><Notes list={bad} />{policy && <p>{owner ? `This counts for ${owner.name} at once.` : used > 1 ? `${num(used)} applications use this policy. The change counts in all of them at once.` : 'One application uses this policy. The change counts there at once.'} People who are in already keep their session until it ends.</p>}</div>,
    }));
    if (sure) save.mutate();
  };
  const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  return (
    <Dialog wide title={policy ? `Edit ${policy.name}` : 'Add policy'} stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={submit} footer={<><Button className="left" aria-expanded={testing} onClick={() => setTesting(!testing)}><FlaskConical size={14} /> {testing ? 'Hide the test' : 'Test before saving'}</Button><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending}>{policy ? 'Save policy' : 'Add policy'}</Button></>}>
      <Field label="Name"><input value={name} placeholder="Everybody at the company" autoComplete="off" onChange={(e) => setName(e.target.value)} /></Field>
      {!servers && <Field label="What it does" hint={DECISIONS.find(([id]) => id === decision)?.[2]}><select value={decision} onChange={(e) => setDecision(e.target.value)}>{DECISIONS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field>}
      <RulesForm lines={lines} decision={decision} onChange={setLines} />
      {servers && (
        <section className="rule-part">
          <h3>On the server</h3>
          <Field label="User names that they can use" hint="One per line, such as ubuntu. They have to exist on the server."><textarea rows={2} value={users} spellCheck={false} onChange={(e) => setUsers(e.target.value)} /></Field>
          <SwitchLine title="Also the first part of their email address" about="ana@example.com can sign in as ana." checked={alias} onChange={setAlias} />
          <div className="field" role="group" aria-label="What they may do"><span>What they may do</span><div className="checks">{CAPABILITIES.map(([id, label]) => <label key={id}><input type="checkbox" checked={can.includes(id)} onChange={() => setCan(toggle(can, id))} /> {label}</label>)}</div></div>
        </section>
      )}
      {(signsIn || decision === 'non_identity') && (
        <details className="ac-more" open={!!policy && (why || approval || isolated || mfa !== 'same')}>
          <summary>More for people whom this policy lets in</summary>
          <div className="stack">
            {!servers && <Field label="Ask to sign in again after"><select value={session} onChange={(e) => setSession(e.target.value)}>{sessionChoices(policy?.session_duration, POLICY_CHOICES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field>}
            {signsIn && !servers && (
              <>
                <SwitchLine title="Ask why they need it" about="People write a reason before they get in. It stands in the log." checked={why} onChange={(on) => { setWhy(on); if (!on) setApproval(false); }} />
                {why && <Field label="Question (optional)"><input value={prompt} placeholder="What are you working on?" onChange={(e) => setPrompt(e.target.value)} /></Field>}
                <SwitchLine title="Somebody has to approve" about="Cloudflare sends an email to the people who can approve, at the start of each session." checked={approval} onChange={(on) => { setApproval(on); if (on) setWhy(true); }} />
                {approval && (simple ? <div className="rule-fields"><Field label="People who can approve" hint="One email address per line"><textarea rows={3} value={approvers} spellCheck={false} onChange={(e) => setApprovers(e.target.value)} /></Field><Field label="Approvals needed"><input inputMode="numeric" value={needed} onChange={(e) => setNeeded(e.target.value)} /></Field></div> : <p className="small muted">This policy has several groups or lists of people who approve. They stay as they are. Change them in Cloudflare.</p>)}
                <SwitchLine title="Open it in an isolated browser" about="The page runs at Cloudflare and not on the device. Needs Browser Isolation, which costs extra." checked={isolated} onChange={setIsolated} />
              </>
            )}
            {signsIn && <MfaFields value={mfa} onChange={setMfa} ways={ways} onWays={setWays} time={mfaTime} onTime={setMfaTime} servers={servers} same="As the application does it" />}
          </div>
        </details>
      )}
      <section className="ac-preview" aria-live="polite">
        <h3>In plain words</h3>
        <p>{lines.include.length && !problemOf(lines) ? saysPolicy(now, names) : 'Choose who this is about. What it means then stands here.'}</p>
        {signsIn && lines.include.length > 0 && <p className="small muted">Everybody who signs in takes a seat of your Zero Trust plan. If all are taken, new people are turned away.</p>}
        <Notes list={settled(notes)} />
      </section>
      {testing && <section ref={test} className="rule-part"><h3>Test</h3><PolicyTest of={JSON.stringify([decision, rules])} policies={() => { const text = problemOf(lines); if (text) throw new Error(text); return [ruleBody({}, { name: name.trim() || 'Test', decision, ...rules })]; }} /></section>}
      <FormError error={wrong ?? save.error} attempt={attempt} />
    </Dialog>
  );
}

export const SwitchLine = ({ title, about, checked, disabled, onChange }: { title: string; about?: ReactNode; checked: boolean; disabled?: boolean; onChange: (on: boolean) => void }) => (
  <div className="row between"><div><div>{title}</div>{about && <div className="small muted">{about}</div>}</div><Switch label={title} checked={checked} disabled={disabled} onChange={onChange} /></div>
);

/** The second factor that Access asks for by itself, whatever the login method did. */
export function MfaFields({ value, onChange, ways, onWays, time, onTime, servers, same }: { value: Mfa; onChange: (value: Mfa) => void; ways: string[]; onWays: (ways: string[]) => void; time: string; onTime: (time: string) => void; servers?: boolean; same: string }) {
  return (
    <>
      <Field label="Second factor from Access" hint="Access can ask for one by itself, whatever the login method does. It has to be turned on under Settings first."><select value={value} onChange={(e) => onChange(e.target.value as Mfa)}><option value="same">{same}</option><option value="own">Ask for one</option><option value="off">Never ask for one</option></select></Field>
      {value === 'own' && (
        <div className="rule-fields">
          <div className="field" role="group" aria-label="Kinds that count"><span>Kinds that count</span><div className="checks">{(servers ? SSH_AUTHENTICATORS : AUTHENTICATORS).map(([id, label]) => <label key={id}><input type="checkbox" checked={ways.includes(id)} onChange={() => onWays(ways.includes(id) ? ways.filter((w) => w !== id) : [...ways, id])} /> {label}</label>)}</div></div>
          <Field label="Ask for it again after"><select value={time} onChange={(e) => onTime(e.target.value)}>{sessionChoices(time, MFA_TIMES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field>
        </div>
      )}
    </>
  );
}

/* ---------- The window for a group ---------- */

/** `group` has to be loaded by itself, because it is compared with that before saving. */
export function GroupDialog({ group: given, onSaved, onClose }: { group?: Row; onSaved?: (id: string) => void; onClose: () => void }) {
  const account = useAccount(), path = `/accounts/${account.id}/access/groups`, { key } = useResource(LISTS.groups);
  const [group] = useState(given), [name, setName] = useState<string>(group?.name ?? ''), [lines, setLines] = useState(() => linesOf(group));
  const [wrong, setWrong] = useState<string | null>(null), [attempt, setAttempt] = useState(0);
  const rules = rulesFrom(lines), names = useRuleNames([...rules.include, ...rules.require, ...rules.exclude]);
  // A group has no decision of its own. What would let everybody in is worth a word here too.
  const notes = lines.include.length ? notesOf({ decision: 'allow', ...rules }, names).filter((n) => !/^Service tokens/.test(n.text)) : [];
  const save = useAction(async () => {
    const change = { name: name.trim(), ...rules };
    if (group) {
      const fresh = await get<Row>(`${path}/${enc(group.id)}`);
      if (changedSince(group, fresh, {}, { keep: ['name', 'include', 'exclude', 'require'] })) throw new Error('This group was changed elsewhere after you opened it, so nothing was saved. Close this window and open it again.');
      await call({ method: 'PUT', path: `${path}/${enc(group.id)}`, body: ruleBody(fresh, change) });
      return onSaved?.(group.id);
    }
    const { result } = await call<Row>({ method: 'POST', path, body: ruleBody({}, change) });
    if (result?.id) onSaved?.(result.id);
  }, { success: group ? 'Group saved' : 'Group added', refresh: [key, ['access-group', account.id]], needs: GROUPS_NEED, inline: true, onDone: onClose });
  const submit = async () => {
    if (save.isPending) return;
    const text = !name.trim() ? 'Enter a name.' : problemOf(lines), bad = notes.filter((n) => n.level === 'bad');
    setAttempt((n) => n + 1);
    setWrong(text);
    if (text) return;
    if (!group || (await ask({ title: `Save ${group.name}?`, body: <div className="stack tight"><p>Every policy with this group counts for these people at once. {saysWho(rules, names)}.</p><Notes list={bad} /></div>, action: 'Save group', safe: !bad.length }))) save.mutate();
  };
  return (
    <Dialog wide title={group ? `Edit ${group.name}` : 'Add group'} stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={submit} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending}>{group ? 'Save group' : 'Add group'}</Button></>}>
      <Field label="Name"><input value={name} placeholder="Engineers" autoComplete="off" onChange={(e) => setName(e.target.value)} /></Field>
      <RulesForm lines={lines} onChange={setLines} />
      <section className="ac-preview" aria-live="polite"><h3>In plain words</h3><p>{problemOf(lines) ? 'Choose who belongs to this group.' : `In this group: ${saysWho(rules, names)}.`}</p><Notes list={settled(notes)} /></section>
      <FormError error={wrong ?? save.error} attempt={attempt} />
    </Dialog>
  );
}

/* ---------- Buttons above the lists ---------- */

export function AddPolicy() {
  const [open, setOpen] = useState(false);
  return <><Button kind="primary" onClick={() => setOpen(true)}><Plus size={15} /> Add policy</Button>{open && <PolicyDialog onSaved={(id) => go('access', 'policies', id)} onClose={() => setOpen(false)} />}</>;
}
export function AddGroup() {
  const [open, setOpen] = useState(false);
  return <><Button kind="primary" onClick={() => setOpen(true)}><Plus size={15} /> Add group</Button>{open && <GroupDialog onSaved={(id) => go('access', 'groups', id)} onClose={() => setOpen(false)} />}</>;
}

/** A policy in one line of a list, with what it means. */
export const PolicyLine = ({ policy, names, children }: { policy: Policy; names: Names; children?: ReactNode }) => (
  <div className="ac-policy">
    <div className="grow"><h3><span className="break">{policy.name || 'Policy without a name'}</span> <Badge status={policy.decision} label={decisionName(policy.decision)} /></h3><p className="break">{saysPolicy(policy, names)}</p><Extras policy={policy} /></div>
    {children}
  </div>
);
export const Gone = ({ what, list }: { what: string; list: 'apps' | 'policies' | 'groups' | 'users' }) => <Empty title={`This ${what} no longer exists`} action={<Button onClick={() => go('access', list)}>Show the list</Button>}>It may have been deleted since the list was loaded.</Empty>;
