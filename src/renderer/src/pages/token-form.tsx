import { Plus, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useAccount, useZones } from '../lib/account';
import { call, enc, get, useAction } from '../lib/api';
import { changesOf, differences, draftOf, EMPTY, endOf, grantsOf, limitsProblem, nameProblem, permissionsFor, permissionsProblem, risksOf, sameToken, startWith, TEMPLATES, tokenBody, toggleLevel, type ApiToken, type Block, type Draft, type Ending, type Grant, type Kind, type Owner, type Permission, type PermissionGroup } from '../lib/api-tokens';
import { dateTime, num } from '../lib/format';
import { DateInput } from '../ui/date-input';
import { ask, Async, Button, Dialog, Field, IconButton, SearchBox, Segmented } from '../ui/kit';
import { Choices, StepDialog } from '../ui/steps';
import { toast } from '../ui/toast';
import { Pick } from './members';
import { AppWarning, defOf, inUse, useAppToken, useMe, usePermissions, useTokenBase, useTokenKeys, Warning } from './token-data';
import { useSecretOnItsWay, type Secret } from './token-secret';

interface Props {
  owner: Owner;
  /** The token that is changed. Without it, a new one is made. */
  token?: ApiToken;
  /** Gets the secret of a new token. */
  onMade?: (secret: Secret) => void;
  onClose: () => void;
}

/** A form for a new token, or for what an old one may do. It opens as soon as it is known what can be chosen. */
export function TokenForm(props: Props) {
  const groups = usePermissions(props.owner), me = useMe(props.owner === 'user');
  if (groups.data && (props.owner === 'account' || !me.isPending)) return <Form {...props} groups={groups.data} user={me.data?.id} />;
  return (
    <Dialog title={props.token ? `Edit ${props.token.name}` : 'Create token'} onClose={props.onClose} footer={<Button onClick={props.onClose}>Cancel</Button>}>
      <Async query={groups} bare needs={defOf(props.owner).needs}>{() => null}</Async>
    </Dialog>
  );
}

const PLACES: [Kind, string][] = [['zones', 'Chosen domains'], ['all-zones', 'All domains'], ['account', 'This account'], ['user', 'Your login'], ['every-zone', 'All domains of all accounts'], ['every-account', 'All accounts']];
const ENDINGS: [Ending, string][] = [['7', 'In 7 days'], ['30', 'In 30 days'], ['90', 'In 90 days'], ['365', 'In one year'], ['date', 'On a day'], ['never', 'Never']];
const day = (time: string) => new Date(time).toLocaleDateString(undefined, { dateStyle: 'medium', timeZone: 'UTC' });

function Form({ owner, token, onMade, onClose, groups, user }: Props & { groups: PermissionGroup[]; user?: string }) {
  const account = useAccount(), zones = useZones(), base = useTokenBase(owner), needs = defOf(owner).needs!;
  const [start] = useState<Draft>(() => (token ? draftOf(token, groups, account.id) : EMPTY)), [draft, setDraft] = useState(start);
  const [template, setTemplate] = useState(TEMPLATES[0].id), [used, setUsed] = useState(''), [missing, setMissing] = useState<string[]>([]);
  const steps = token ? ['Permissions', 'Limits', 'Check'] : ['Purpose', 'Permissions', 'Limits', 'Check'], [step, setStep] = useState(0), at = steps[step];
  const [problem, setProblem] = useState<string | null>(null), [attempt, setAttempt] = useState(0);
  const use = inUse(useAppToken(), token?.id ?? ''), own = token ? use : 'no';
  const set = (change: Partial<Draft>) => setDraft((d) => ({ ...d, ...change }));
  const change = (key: number, next: Partial<Block>) => setDraft((d) => ({ ...d, blocks: d.blocks.map((b) => (b.key === key ? { ...b, ...next } : b)) }));
  const names = new Map((zones.data ?? []).map((z) => [z.id, z.name])), zoneName = (id: string) => names.get(id);
  const words = (d: Draft) => grantsOf(tokenBody(d, groups, account.id, token).policies, owner, account.id, zoneName, groups);

  const send = useAction(async () => {
    const body = tokenBody(draft, groups, account.id, token);
    if (!token) {
      const { result } = await call<ApiToken & { value?: string }>({ method: 'POST', path: base, body });
      if (!result?.value) throw new Error('Cloudflare made the token, but did not send its secret. Open it in the list and make a new secret.');
      // The secret goes to its window and nowhere else. That one stands alone, so this one closes without waiting for the lists.
      onMade?.({ name: body.name, value: result.value, odd: differences(body, result) });
      return onClose();
    }
    const path = `${base}/${enc(token.id)}`;
    if (!sameToken(token, await get<ApiToken>(path))) throw new Error('This token was changed elsewhere after you opened it. Close this window and open it again, so that the other change is not lost.');
    const { result } = await call<ApiToken | null>({ method: 'PUT', path, body }), odd = result ? differences(body, result) : [];
    if (odd.length) throw new Error(`Cloudflare did not save ${odd.join(' and ')} as you chose. Close this window and look at the token.`);
  }, { success: token ? 'Changes saved' : 'Token created', refresh: useTokenKeys(owner), needs, inline: true, onDone: onClose });
  useSecretOnItsWay(!token && send.isPending);

  const next = async () => {
    setAttempt((n) => n + 1);
    const wrong = at === 'Permissions' ? (token && nameProblem(draft.name)) || permissionsProblem(draft, groups) : at === 'Limits' ? limitsProblem(draft, Date.now(), token) : null;
    setProblem(wrong);
    if (wrong) return;
    if (at === 'Purpose') {
      const chosen = TEMPLATES.find((t) => t.id === template)!, name = draft.name.trim() || (chosen.id === 'own' ? '' : chosen.name);
      if (nameProblem(name)) return setProblem(nameProblem(name));
      const from = used === template ? undefined : startWith(chosen, groups, owner, user);
      if (from) setMissing(from.missing);
      setUsed(template);
      set({ name, ...(from && { blocks: from.blocks }) });
    }
    if (at !== 'Check') return setStep(step + 1);
    if (token && JSON.stringify(draft) === JSON.stringify(start)) { toast.ok('Nothing was changed'); return onClose(); }
    if (own === 'yes' && !(await ask({ title: 'Change the token of Slopflare?', body: 'What you take away stops working in this app at once. Slopflare may then no longer be able to give it back.', action: 'Save changes', typeToConfirm: 'my own token' }))) return;
    send.mutate();
  };

  return (
    <StepDialog title={token ? `Edit ${token.name}` : owner === 'account' ? 'Create a token of this account' : 'Create a token of your own'} steps={steps} step={step} busy={send.isPending} attempt={attempt} error={problem ?? send.error?.message}
      onBack={() => { setProblem(null); send.reset(); setStep(step - 1); }} onNext={next} next={at !== 'Check' ? 'Continue' : token ? 'Save changes' : 'Create token'} unsaved={JSON.stringify(draft) !== JSON.stringify(start)} onClose={onClose}>
      {at === 'Purpose' && (
        <>
          <Field label="Name" hint="Say what uses the token, so that you know later whether it can go."><input value={draft.name} maxLength={120} placeholder={template === 'own' ? 'Backup script' : TEMPLATES.find((t) => t.id === template)!.name} onChange={(e) => set({ name: e.target.value })} /></Field>
          <Choices label="What is it for?" value={template} onChange={setTemplate} options={TEMPLATES.map((t) => [t.id, t.name, t.about])} />
        </>
      )}
      {at === 'Permissions' && (
        <>
          <AppWarning use={own} what="what you take away here stops working in the app." />
          {token && <Field label="Name"><input value={draft.name} maxLength={120} onChange={(e) => set({ name: e.target.value })} /></Field>}
          {missing.length > 0 && <Warning>Some permissions for this cannot be given here: {missing.join(', ')}. Your role in the account, or the token of Slopflare, may not allow it.</Warning>}
          {draft.blocks.map((b, i) => (
            <Part key={b.key} n={i + 1} block={b} owner={owner} user={user} groups={groups} zones={zones} grant={b.kept && grantsOf([b.kept], owner, account.id, zoneName, groups)[0]} onChange={(next) => change(b.key, next)} onRemove={draft.blocks.length > 1 && !b.kept ? () => set({ blocks: draft.blocks.filter((x) => x.key !== b.key) }) : undefined} />
          ))}
          <div><Button onClick={() => set({ blocks: [...draft.blocks, { key: Math.max(-1, ...draft.blocks.map((b) => b.key)) + 1, where: { kind: draft.blocks.some((b) => b.where.kind === 'zones' && !b.kept) ? 'account' : 'zones', zones: [] }, groups: [] }] })}><Plus size={14} /> Add another place</Button></div>
        </>
      )}
      {at === 'Limits' && (
        <>
          <div className="mv-pair">
            <Field label="The token ends" hint="Afterwards it does nothing any more. You can still choose a later day."><select value={draft.ending} onChange={(e) => set({ ending: e.target.value as Ending })}>{[...(token?.expires_on ? [['same', `On ${day(token.expires_on)}, as before`] as [Ending, string]] : []), ...ENDINGS].map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field>
            {draft.ending === 'date' && <Field label="Day" hint="It ends when this day begins in UTC."><DateInput type="date" value={draft.date} onChange={(e) => set({ date: e.target.value })} /></Field>}
          </div>
          <Field label="Works only from these IP addresses (optional)" hint="One address or range per line. Without any, it works from everywhere."><textarea rows={3} spellCheck={false} value={draft.allowed} placeholder="192.0.2.10&#10;198.51.100.0/24" onChange={(e) => set({ allowed: e.target.value })} /></Field>
          <Field label="Never works from these IP addresses (optional)" hint="Also not if they are part of a range above."><textarea rows={2} spellCheck={false} value={draft.blocked} onChange={(e) => set({ blocked: e.target.value })} /></Field>
          {own !== 'no' && <AppWarning use={own} what="it has to be allowed from the IP address of this computer." />}
          {token?.not_before && <p className="muted small">It starts to work on {dateTime(token.not_before)}. That stays as it is.</p>}
        </>
      )}
      {at === 'Check' && <Check draft={draft} token={token} after={words(draft)} before={token && words(start)} own={own} />}
    </StepDialog>
  );
}

/** One place with the permissions that count there. */
function Part({ n, block: b, owner, user, groups, zones, grant, onChange, onRemove }: { n: number; block: Block; owner: Owner; user?: string; groups: PermissionGroup[]; zones: ReturnType<typeof useZones>; grant?: Grant; onChange: (next: Partial<Block>) => void; onRemove?: () => void }) {
  const [first] = useState(b.where.kind);
  if (grant) return <section className="trust-right"><strong>{grant.denies ? 'Takes away' : 'Stays as it is'}: {grant.text}</strong><p className="small muted break">{grant.names.join(', ')}</p><p className="small muted">Slopflare cannot show this part in a form, so it stays. Cloudflare can change it.</p></section>;
  const { kind, zones: chosen } = b.where, known = zones.data ?? [], strange = chosen.filter((z) => !known.some((k) => k.id === z));
  const places = PLACES.filter(([id]) => (id === 'user' ? owner === 'user' && !!user : id.startsWith('every-') ? id === first : true));
  return (
    <section className="trust-right" aria-label={`Place ${n}`}>
      <div className="row between wrap">
        <Segmented<Kind> label="Where these permissions count" value={kind} onChange={(to) => onChange({ where: { kind: to, zones: chosen, ...(to === 'user' && { user }) } })} options={places} />
        {onRemove && <IconButton label={`Remove place ${n}`} danger onClick={onRemove}><Trash2 size={15} /></IconButton>}
      </div>
      {kind === 'zones' && (zones.error && !zones.data ? <p className="form-error">Slopflare could not load your domains: {zones.error.message}</p> : <Pick label="Domains" items={[...known.map((z) => ({ id: z.id, name: z.name })), ...strange.map((z) => ({ id: z, name: 'A domain whose name is not known', note: z }))]} chosen={chosen} onChange={(ids) => onChange({ where: { ...b.where, zones: ids } })} empty={zones.isPending ? 'Loading' : 'There are no domains in this account.'} />)}
      {kind === 'all-zones' && <p className="small muted">Also domains that are added later.</p>}
      {kind.startsWith('every-') && <Warning>This reaches every account that you can open. Choose another place to limit it to this one.</Warning>}
      <Permissions key={kind} groups={groups} kind={kind} chosen={b.groups} onChange={(ids) => onChange({ groups: ids })} />
    </section>
  );
}

/** Every product with the levels that can be given. What is chosen already comes first, but nothing jumps while somebody chooses. */
function Permissions({ groups, kind, chosen, onChange }: { groups: PermissionGroup[]; kind: Kind; chosen: string[]; onChange: (ids: string[]) => void }) {
  const all = useMemo(() => permissionsFor(groups, kind), [groups, kind]);
  const [text, setText] = useState(''), [category, setCategory] = useState(''), [first] = useState(chosen);
  const words = text.trim().toLowerCase(), has = (p: Permission, ids: string[]) => p.levels.some((l) => ids.includes(l.id));
  const shown = [...all.filter((p) => has(p, first)), ...all.filter((p) => !has(p, first))].filter((p) => (!category || p.category === category) && `${p.label} ${p.base} ${p.category}`.toLowerCase().includes(words));
  // Those that can neither be given nor are there already only make the list longer.
  const useful = shown.filter((p) => p.levels.some((l) => !l.locked) || has(p, chosen)), locked = shown.length - useful.length;
  const count = all.reduce((n, p) => n + p.levels.filter((l) => chosen.includes(l.id)).length, 0), categories = [...new Set(all.map((p) => p.category))].sort();
  return (
    <div className="field" role="group" aria-label="Permissions">
      <div className="row between wrap">
        <span>Permissions{count > 0 && <span className="faint"> {num(count)} chosen</span>}</span>
        <div className="row"><SearchBox value={text} onChange={setText} placeholder="Find a permission" /><select className="tk-category" aria-label="Kind of permission" value={category} onChange={(e) => setCategory(e.target.value)}><option value="">All kinds</option>{categories.map((c) => <option key={c}>{c}</option>)}</select></div>
      </div>
      <div className="tk-list">
        {useful.map((p) => (
          <div key={p.base} className="tk-row" data-on={has(p, chosen) || undefined}>
            <span className="grow break">{p.label}{p.label !== p.base && <span className="faint small"> {p.base}</span>}</span>
            <span className="tk-levels" role="group" aria-label={p.label}>
              {p.levels.map((l) => { const on = chosen.includes(l.id); return <button key={l.id} type="button" aria-pressed={on} aria-label={`${p.label}: ${l.word}`} disabled={l.locked && !on} title={l.locked ? 'This cannot be given here' : undefined} onClick={() => onChange(toggleLevel(chosen, p, l.id))}>{l.word}</button>; })}
            </span>
          </div>
        ))}
        {!useful.length && <span className="hint tk-none">{all.length ? `Nothing matches${text.trim() ? ` “${text.trim()}”` : ''}.` : 'There is nothing to choose here.'}</span>}
      </div>
      <span className="hint">Edit includes reading.{locked > 0 && ` ${num(locked)} more cannot be given here, because your role or the token of Slopflare does not allow it.`}</span>
    </div>
  );
}

const Names = ({ names }: { names: string[] }) => <div className="tk-names">{names.map((n) => <span key={n}>{n}</span>)}</div>;
/** What a token may do, place by place. */
export const Grants = ({ grants }: { grants: Grant[] }) => (
  <dl className="tk-grants">
    {grants.map((g, i) => <div key={i} data-denies={g.denies}><dt className="break">{g.denies && 'Not allowed: '}{g.text}</dt><dd>{g.names.length ? <Names names={g.names} /> : <span className="faint">Nothing</span>}</dd></div>)}
  </dl>
);

function Check({ draft, token, after, before, own }: { draft: Draft; token?: ApiToken; after: Grant[]; before?: Grant[]; own: 'yes' | 'no' | 'unknown' }) {
  const end = endOf(draft, token), risks = risksOf(after.filter((g) => !g.denies).flatMap((g) => g.names)), list = (text: string) => text.split(/[\n,\s]+/).filter(Boolean).join(', ');
  const { gained, lost } = before ? changesOf(before, after) : { gained: [], lost: [] };
  return (
    <>
      <AppWarning use={own} what="everything that it no longer allows stops working in the app at once." />
      {risks.map((r) => <Warning key={r}>{r}</Warning>)}
      <dl className="mv-sum">
        <dt>Name</dt><dd>{draft.name}</dd>
        <dt>Ends</dt><dd>{end ? `On ${day(end)}` : 'Never'}</dd>
        <dt>Works from</dt><dd>{list(draft.allowed) || 'Every IP address'}{draft.blocked.trim() && `, but not from ${list(draft.blocked)}`}</dd>
      </dl>
      <Grants grants={after} />
      {before && (gained.length > 0 || lost.length > 0) && (
        <div className="inset stack tight">
          {gained.length > 0 && <div><strong>New</strong><ul className="trust-list">{gained.map((g) => <li key={g}>{g}</li>)}</ul></div>}
          {lost.length > 0 && <div><strong>Taken away</strong><ul className="trust-list">{lost.map((g) => <li key={g}>{g}</li>)}</ul></div>}
        </div>
      )}
      {!token && <p className="muted small">Cloudflare shows the secret of the token only once, right after this.</p>}
    </>
  );
}
