import { ArrowUpRight, Info, LoaderCircle, Pencil, Plus, Send, Trash2, TriangleAlert, UserPlus } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { SECTIONS } from '../data/resources';
import { useAccount, useZones } from '../lib/account';
import { bridge, call, enc, get, getAll, useAction, useApi } from '../lib/api';
import { explain } from '../lib/errors';
import { num } from '../lib/format';
import { leave } from '../lib/leave';
import { emailsIn, emailsProblem } from '../lib/account-settings';
import { aroundNow, inviteAgain, inviteAll, loadAccess, loadPeople, PartlyInvited, saveMember, saveTeam, usersNow } from '../lib/member-save';
import { aroundMember, aroundText, domainGroups, draftProblem, emailOf, givenBy, givesOwner, isAdmin, isIn, isOwner, know, listed, lost, MADE, placeOf, readRights, roleIn, sameSet, scopeFor, scopeOfRole, sentences, toDraft, understand, usersOf, type Around, type Draft, type Known, type Member, type Policy, type ResourceGroup, type Right, type UserGroup } from '../lib/members';
import type { Row } from '../lib/resource';
import { go } from '../lib/route';
import { ask, Async, Badge, Button, Card, Dialog, Empty, Field, FormError, IconButton, Page, SearchBox, Segmented } from '../ui/kit';
import { ResourceCard, useResource } from '../ui/resource';
import './trust.css';

const PAGE = 'members';
const NEEDS = 'Account Settings';
const UNSURE = 'Slopflare does not know whether anybody else can manage people in this account.';
const [memberList, teamList] = SECTIONS.members;
const TABS: [string, string][] = [[memberList.id, memberList.title], [teamList.id, teamList.title], ['domain-groups', 'Domain groups']];
const lower = (text?: string) => (text ?? '').trim().toLowerCase();

export function Members({ tab, id }: { tab?: string; id?: string }) {
  if (id && tab === memberList.id) return <MemberPage key={id} id={id} />;
  if (id && tab === teamList.id) return <TeamPage key={id} id={id} />;
  const shown = TABS.some(([t]) => t === tab) ? tab! : memberList.id;
  return (
    <Page title="Members" actions={<OpenMembers />}>
      <Segmented label="Show" value={shown} onChange={(t) => go(PAGE, t)} options={TABS} />
      {shown === 'domain-groups' ? <DomainGroups /> : <ResourceCard key={shown} def={shown === teamList.id ? teamList : memberList} toolbar={shown === memberList.id && <InviteButton />} place={[PAGE, shown]} />}
    </Page>
  );
}

function OpenMembers({ label = 'Open in Cloudflare' }: { label?: string }) {
  const account = useAccount();
  return <Button onClick={() => bridge.openExternal(`https://dash.cloudflare.com/${account.id}/members`)}><ArrowUpRight size={14} /> {label}</Button>;
}

/* ---------- What is there ---------- */

function useAccess() {
  const account = useAccount();
  return useApi(['member-access', account.id], () => loadAccess(account.id));
}

/** Everything that a change of rights makes old. */
const useStale = () => {
  const account = useAccount();
  return [['member-access', account.id], ['member', account.id], ['member-list', account.id], ['resource', `/accounts/${account.id}/members`], ['resource', `/accounts/${account.id}/iam/user_groups`]];
};

const useMembers = () => {
  const account = useAccount();
  return useApi(['member-list', account.id], () => getAll<Member>(`/accounts/${account.id}/members`));
};

/** The person that the token belongs to. A token of the account has none, and others may not say. */
const useMe = () => useApi(['me'], () => get<{ id?: string; email?: string }>('/user').catch(() => null));

/** Who is in these groups. Another list of groups is another question, so a new group never counts as empty. */
function usePeople(teams?: string[]) {
  const account = useAccount();
  return useApi(['member-access', account.id, 'people', ...(teams ?? [])], () => loadPeople(account.id, teams!), { enabled: !!teams });
}

/** False once the window is closed, so that no question appears afterwards. */
function useHere() {
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => { here.current = false; };
  }, []);
  return here;
}

function useNames(known: Known | undefined) {
  const zones = useZones();
  const names = new Map((zones.data ?? []).map((z) => [z.id, z.name]));
  return { zones, zoneName: (id: string) => names.get(id), roleName: roleIn(known) };
}

/* ---------- Showing rights ---------- */

const Line = ({ title, children, end }: { title: ReactNode; children: ReactNode; end?: ReactNode }) => <div className="setting"><div className="grow"><h3 className="break">{title}</h3><p className="break">{children}</p></div>{end}</div>;

/** One policy in words. A policy that is not understood says so, with the roles in it. */
function RightLine({ right, policy, known, through }: { right?: Right; policy?: Policy; known: Known; through?: ReactNode }) {
  const { zoneName, roleName } = useNames(known);
  if (!right) {
    const roles = (policy?.permission_groups ?? []).map((r) => r.name || roleName(r.id));
    return <Line title={roles.length ? listed(roles) : 'Something else'} end={<Badge status="unknown" label="Not clear" />}>{policy?.access === 'deny' ? 'This takes something away. ' : ''}Slopflare does not understand where this counts. Cloudflare shows it. {through}</Line>;
  }
  const shared = domainGroups(known).find((g) => right.refs.some((r) => 'id' in r && r.id === g.id) && !g.name.startsWith(MADE));
  const [text] = sentences([right], roleName, zoneName);
  const roles = listed([...new Set(right.roles.map(roleName))].sort());
  return <Line title={roles}>{text.slice(roles.length + 1).replace(/^./, (c) => c.toUpperCase())} {shared && `These are the domains of the group ${shared.name}. `}{through}</Line>;
}

const NotClear = () => {
  const account = useAccount();
  return <div className="note-box"><Info size={16} /><div>Slopflare does not understand every right here, so it changes none of them. A guess could give access to the whole account. <button type="button" className="link go" onClick={() => bridge.openExternal(`https://dash.cloudflare.com/${account.id}/members`)}>Change them in Cloudflare</button></div></div>;
};

/* ---------- One member ---------- */

function MemberPage({ id }: { id: string }) {
  const account = useAccount();
  const path = `/accounts/${account.id}/members/${enc(id)}`;
  const query = useApi(['member', account.id, id], () => get<Member>(path));
  const access = useAccess(), people = usePeople(access.data?.teams.map((t) => t.id)), me = useMe(), all = useMembers();
  const stale = useStale();
  const [editing, setEditing] = useState<{ member: Member; rights: Right[]; known: Known } | null>(null);
  const member = query.data, data = access.data;
  const known = data && know(account.id, data.roles, data.places, [...(member?.policies ?? []), ...data.teams.flatMap((t) => t.policies ?? [])]);
  const rights = member && known && readRights(member.policies, known, data.teams);
  const you = !!me.data && !!member && (member.user?.id === me.data.id || lower(emailOf(member)) === lower(me.data.email));
  const email = member ? emailOf(member) : '';
  const around = member && known && aroundMember(member, known, data.teams, people.data, all.data, !!people.error);
  const nothing = !rights?.own.length && !rights?.unclear.length && !around?.groups.length;
  const own = you ? 'yes' : me.data ? 'no' : 'unknown';

  const remove = useAction(() => call({ method: 'DELETE', path }), { success: 'Member removed', refresh: stale, needs: NEEDS, onDone: () => leave([PAGE, memberList.id, id], PAGE, memberList.id) });
  const again = useAction(() => inviteAgain(account.id, id, NEEDS), { success: 'Invitation sent again', refresh: stale, needs: NEEDS, onDone: () => leave([PAGE, memberList.id, id], PAGE, memberList.id) });
  const askAgain = async () => {
    if (await ask({ title: `Invite ${email} again?`, body: 'Slopflare takes the open invitation back and sends a new one with the same rights. The link in the old email may stop working.', action: 'Invite again', safe: true })) again.mutate();
  };
  // Another person who can manage people is in the list of members already, whatever is known about the groups.
  const only = around ? around.only : member && all.data?.some((m) => m.id !== member.id && m.status === 'accepted' && givesOwner(m.policies)) ? false : undefined;
  const askRemove = async () => {
    const body = <div className="stack tight">{you && <Warning>This is you. You lose access to this account, and this app loses it too.</Warning>}{only !== false && <Warning>{only ? 'Nobody else can manage people in this account.' : UNSURE}</Warning>}<p>{email} loses access to this account at once.</p></div>;
    if (await ask({ title: `Remove the member ${email}?`, body, action: 'Remove member', typeToConfirm: email.length <= 40 ? email : 'remove' })) remove.mutate();
  };

  return (
    <Page title={member ? email : '\u00a0'} back={{ label: memberList.title, onClick: () => go(PAGE, memberList.id) }} sub={member && [member.user?.first_name, member.user?.last_name].filter(Boolean).join(' ')}
      actions={member && <>{known && rights && !rights.unclear.length && <Button onClick={() => setEditing({ member, rights: rights.own, known })}><Pencil size={14} /> Change rights</Button>}<Button busy={remove.isPending} onClick={askRemove}><Trash2 size={14} /> Remove</Button></>}>
      <Async query={query} bare needs={NEEDS}>
        {(m) => (
          <div className="stack">
            {!!rights?.unclear.length && <NotClear />}
            {you && <div className="note-box"><Info size={16} /><div>This is your own account. Be careful with changes here.</div></div>}
            <Card title="What this person can do">
              <Async query={access} needs={NEEDS}>
                {() => (
                  <>
                    {nothing && (around!.gap ? <Empty title="No rights of their own">{around!.gap}</Empty> : <Empty title="No rights yet">This person is a member, but cannot do anything in this account.</Empty>)}
                    {rights!.own.map((r) => <RightLine key={r.id} right={r} known={known!} />)}
                    {rights!.unclear.map((p, i) => <RightLine key={p.id ?? i} policy={p} known={known!} />)}
                    {around!.groups.map((t) => <TeamRights key={t.id} team={t} known={known!} />)}
                    {!nothing && around!.gap && <p className="table-foot">{around!.gap}</p>}
                  </>
                )}
              </Async>
            </Card>
            <Card title="Account" pad>
              <dl className="kv-list">
                <dt>Status</dt><dd><Badge status={m.status ?? 'unknown'} /> {m.status === 'pending' && <><span className="muted small">The invitation was not accepted yet.</span> <Button busy={again.isPending} onClick={askAgain}>{!again.isPending && <Send size={14} />} Invite again</Button></>}</dd>
                <dt>Two-factor sign-in</dt><dd>{m.user?.two_factor_authentication_enabled === undefined ? 'Not known' : m.user.two_factor_authentication_enabled ? 'On' : 'Off'}</dd>
              </dl>
            </Card>
          </div>
        )}
      </Async>
      {editing && (
        <RightsDialog
          title={`Change what ${email} can do`} who={email} known={editing.known} before={editing.rights} own={own} around={around} look={async () => ({ own, around: await aroundNow(account.id, editing.member) })}
          verb="Save" done="Rights saved" empty="Choose at least one right. To take everything away, remove this member."
          save={(drafts) => saveMember(account.id, editing.member, drafts)} onClose={() => setEditing(null)}
        />
      )}
    </Page>
  );
}

function TeamRights({ team, known }: { team: UserGroup; known: Known }) {
  const link = <>Through the group <button type="button" className="link go" onClick={() => go(PAGE, teamList.id, team.id)}>{team.name}</button></>;
  if (!team.policies?.length) return <Line title={team.name}>A group that this person is in. It has no rights yet.</Line>;
  return team.policies.map((p, i) => <RightLine key={p.id ?? i} right={understand(p, known, true)} policy={p} known={known} through={link} />);
}

/* ---------- One group of people ---------- */

function TeamPage({ id }: { id: string }) {
  const account = useAccount();
  const list = useResource(teamList);
  const access = useAccess(), people = usePeople([id]);
  const [editing, setEditing] = useState<{ team: UserGroup; rights: Right[]; known: Known } | null>(null);
  const row = list.query.data?.rows.find((r) => r.id === id) as UserGroup | undefined;
  const data = access.data, team = data?.teams.find((t) => t.id === id) ?? row;
  const known = data && know(account.id, data.roles, data.places, team?.policies);
  // A group without rights may come without this list.
  const rights = team && known && readRights(team.policies ?? [], known, [], true);
  const me = useMe(), all = useMembers();
  const mine = me.data ? all.data?.find((m) => m.user?.id === me.data!.id || lower(emailOf(m)) === lower(me.data!.email)) : undefined;

  return (
    <Page title={team?.name ?? '\u00a0'} back={{ label: teamList.title, onClick: () => go(PAGE, teamList.id) }} actions={team && known && !rights!.unclear.length && <Button onClick={() => setEditing({ team, rights: rights!.own, known })}><Pencil size={14} /> Change rights</Button>}>
      <Async query={list.query} bare needs={NEEDS}>
        {() => !row ? <Card><Empty title="This group no longer exists">It may have been deleted since the list was loaded.</Empty></Card> : (
          <div className="stack">
            {!!rights?.unclear.length && <NotClear />}
            <Card title="What people in this group can do">
              <Async query={access} needs={NEEDS}>
                {() => (
                  <>
                    {!rights!.own.length && !rights!.unclear.length && <Empty title="No rights yet" action={<Button kind="primary" onClick={() => setEditing({ team: team!, rights: [], known: known! })}><Plus size={15} /> Add rights</Button>}>People get nothing from this group until you choose what it may do.</Empty>}
                    {rights!.own.map((r) => <RightLine key={r.id} right={r} known={known!} />)}
                    {rights!.unclear.map((p, i) => <RightLine key={p.id ?? i} policy={p} known={known!} />)}
                  </>
                )}
              </Async>
            </Card>
            <ResourceCard def={teamList.child!(row as unknown as Row)} parent={row as unknown as Row} refresh={[['member-access', account.id]]} />
          </div>
        )}
      </Async>
      {editing && (
        <RightsDialog
          title={`Change what the group ${editing.team.name} can do`} who={`Everybody in ${editing.team.name}`} known={editing.known} before={editing.rights} own={isIn(mine, people.data?.[id])} team
          look={async () => ({ own: isIn(mine, (await loadPeople(account.id, [id]).catch(() => undefined))?.[id]) })}
          verb="Save" done="Rights saved" save={(drafts) => saveTeam(account.id, editing.team, drafts)} onClose={() => setEditing(null)}
        />
      )}
    </Page>
  );
}

/* ---------- The form ---------- */

type Mode = 'zones' | 'group' | 'all';
interface Block {
  key: number;
  id?: string;
  mode: Mode;
  zones: string[];
  group: string;
  roles: string[];
}

/** Beside the text of a button. The button is not turned off, because it would lose the focus. */
const Looking = () => <LoaderCircle size={14} className="spin" />;
const Warning = ({ children }: { children: ReactNode }) => <div className="trust-warn"><TriangleAlert size={16} /><div>{children}</div></div>;

/** A list with boxes, and a search if it is long. */
export function Pick({ label, items, chosen, onChange, empty }: { label: string; items: { id: string; name: string; note?: string }[]; chosen: string[]; onChange: (ids: string[]) => void; empty: string }) {
  const [text, setText] = useState('');
  // What is already chosen comes first, but nothing jumps while somebody chooses.
  const [first] = useState(chosen);
  const id = useId();
  const words = lower(text), shown = [...items.filter((i) => first.includes(i.id)), ...items.filter((i) => !first.includes(i.id))].filter((i) => `${i.name} ${i.note ?? ''}`.toLowerCase().includes(words));
  return (
    <div className="field" role="group" aria-labelledby={id}>
      <div className="row between"><span id={id}>{label}{chosen.length > 0 && <span className="faint"> {num(chosen.length)} chosen</span>}</span>{items.length > 7 && <SearchBox value={text} onChange={setText} placeholder={`Find ${label.toLowerCase()}`} />}</div>
      <div className="checks trust-pick">
        {!shown.length ? <span className="hint" style={{ padding: 6 }}>{items.length ? `Nothing matches “${text}”.` : empty}</span> : shown.map((i) => (
          <label key={i.id}><input type="checkbox" checked={chosen.includes(i.id)} onChange={() => onChange(chosen.includes(i.id) ? chosen.filter((x) => x !== i.id) : [...chosen, i.id])} /><span className="grow break">{i.name}{i.note && <span className="hint">{i.note}</span>}</span></label>
        ))}
      </div>
    </div>
  );
}

/** What the question before saving says beside the rights themselves. */
interface Beside {
  /** Whether these are the rights of the person who uses this app. */
  own: 'yes' | 'no' | 'unknown';
  /** What a member has through groups. */
  around?: Around;
}

function RightsDialog({ title, who, known, before, own = 'no', around, look, team, invite, verb, done, empty, save, onClose }: Partial<Beside> & {
  title: string;
  /** Who gets these rights, as the start of a sentence. */
  who: string;
  known: Known;
  before: Right[];
  /** Reads the same again, right before the question. */
  look?: () => Promise<Beside>;
  /** The rights belong to a group of people. */
  team?: boolean;
  invite?: boolean;
  verb: string;
  done: string;
  /** Shown if no right is left. Without it, none is allowed. */
  empty?: string;
  save: (drafts: Draft[], email: string) => Promise<unknown>;
  onClose: () => void;
}) {
  const { zones, zoneName, roleName } = useNames(known);
  const groups = domainGroups(known).filter((g) => !g.name.startsWith(MADE));
  const [start] = useState<Block[]>(() => {
    const blocks = before.map((r, key): Block => { const d = toDraft(r, known); return { key, id: r.id, mode: r.where.all ? 'all' : d.group ? 'group' : 'zones', zones: r.where.all ? [] : r.where.zones, group: d.group ?? '', roles: r.roles }; });
    return blocks.length ? blocks : [{ key: 0, mode: 'zones', zones: [], group: '', roles: [] }];
  });
  const [blocks, setBlocks] = useState(start);
  const [email, setEmail] = useState('');
  const [error, setError] = useState(''), [attempt, setAttempt] = useState(0);
  const here = useHere(), [looking, setLooking] = useState(false);
  const stale = useStale();
  const run = useAction((drafts: Draft[]) => save(drafts, email).catch((e) => {
    // Whoever was invited must not get a second invitation.
    if (e instanceof PartlyInvited) setEmail(e.left.join(', '));
    throw e;
  }), { success: invite && emailsIn(email).length > 1 ? 'Invitations sent' : done, refresh: stale, needs: NEEDS, inline: true, onDone: onClose });

  /** Roles for the whole account and roles for domains are different ones. What a person already has can stay. */
  const fits = (b: Block, role: string) => { const old = before.find((r) => r.id === b.id), scope = scopeOfRole(known.roles.get(role)); return b.mode === 'all' ? scope === 'account' || !!(old?.where.all && old.roles.includes(role)) : scope === 'zone'; };
  const toDrafts = (list: Block[]) => list.map((b): Draft => ({ ...(b.id ? { id: b.id } : {}), roles: b.roles.filter((r) => fits(b, r)), where: b.mode === 'all' ? { all: true } : { all: false, zones: b.mode === 'group' ? (groups.find((g) => g.id === b.group)?.zones ?? []) : b.zones }, ...(b.mode === 'group' && b.group ? { group: b.group } : {}) }));
  const drafts = toDrafts(blocks);
  const complete = drafts.filter((d) => d.roles.length && (d.where.all || d.where.zones.length));
  const summary = sentences(complete, roleName, zoneName);
  /** People in a group can have more than the group gives. */
  const through = team ? ' through this group' : '';
  const strong = [...new Set(complete.filter((d) => d.where.all).flatMap((d) => d.roles.map(roleName)).filter(isAdmin))];
  const change = (key: number, patch: Partial<Block>) => setBlocks((list) => list.map((b) => (b.key === key ? { ...b, ...patch } : b)));

  const submit = async () => {
    if (run.isPending || looking) return;
    setError('');
    setAttempt((n) => n + 1);
    const problem = (invite && emailsProblem(email)) || (!blocks.length && empty) || (blocks.some((b) => b.mode === 'group' && !b.group) && 'Choose a domain group.') || draftProblem(drafts, known);
    if (problem) return setError(problem);
    if (!invite && JSON.stringify(toDrafts(start)) === JSON.stringify(drafts) && before.length) return onClose();
    const people = invite ? emailsIn(email) : [], name = invite ? listed(people) : who;
    let now: Beside = { own, around };
    if (look) {
      setLooking(true);
      try {
        now = await look();
      } catch (e) {
        return setError(explain(e, NEEDS));
      } finally {
        setLooking(false);
      }
      if (!here.current) return;
    }
    const teams = now.around?.groups ?? [];
    const gone = lost(before, [...drafts, ...(now.around ? givenBy(teams, now.around.known) : [])], roleName, zoneName);
    const loses = now.own !== 'no' && before.some((r) => r.roles.some((x) => isOwner(roleName(x)))) && !drafts.some((d) => d.where.all && d.roles.some((x) => isOwner(roleName(x)))) && !teams.some((t) => givesOwner(t.policies));
    const yes = await ask({
      title: invite ? (people.length > 1 ? `Invite ${people.length} people?` : `Invite ${name}?`) : now.own === 'yes' ? 'Change your own rights?' : 'Save these rights?',
      body: (
        <div className="stack tight">
          {now.own === 'yes' && <Warning>{team ? 'You are in this group, so these are also your own rights.' : 'These are your own rights.'} If you take away too much, you cannot give it back to yourself, and this app loses it too.</Warning>}
          {now.own === 'unknown' && <Warning>{team ? 'Slopflare could not check whether you are in this group. If you are, you could lock yourself out.' : 'Slopflare does not know who you are. If this is you, you could lock yourself out.'}</Warning>}
          {loses && now.around && now.around.only !== false && <Warning>{now.around.only ? 'Afterwards, nobody in this account can manage people.' : UNSURE}</Warning>}
          {strong.length > 0 && <Warning>{listed(strong)} can do nearly everything in this account.{strong.some(isOwner) && ' That includes the bills, and inviting and removing people, also you.'}</Warning>}
          <p>{summary.length ? `${name} will be able to use${through}:` : `${name} will not be able to do anything through this.`}</p>
          {summary.length > 0 && <ul className="trust-list">{summary.map((s) => <li key={s}>{s}</li>)}</ul>}
          {gone.length > 0 && <p>No longer{through}: {gone.join(' ')}</p>}
          {now.around && aroundText(now.around, zoneName).map((t) => <p key={t}>{t}</p>)}
          {invite && <p>Cloudflare sends an invitation to {people.length > 1 ? 'each of these addresses' : 'this address'} by email.</p>}
        </div>
      ),
      action: invite ? 'Invite' : 'Save rights', safe: now.own === 'no' && !strong.length, typeToConfirm: now.own === 'yes' ? 'my own rights' : undefined,
    });
    if (yes) run.mutate(drafts);
  };

  const seen = zones.data ?? [];
  return (
    <Dialog wide title={title} stay={run.isPending} onClose={() => { if (!run.isPending) onClose(); }} onSubmit={submit} footer={<><Button className="left" onClick={() => setBlocks((list) => [...list, { key: Math.max(-1, ...list.map((b) => b.key)) + 1, mode: 'zones', zones: [], group: '', roles: [] }])}><Plus size={14} /> Add another right</Button><Button disabled={run.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={run.isPending}>{looking && <Looking />}{verb}</Button></>}>
      {own === 'yes' && <Warning>{team ? 'You are in this group.' : 'This is your own account.'} If you take away too much, only another Super Administrator can give it back.</Warning>}
      {invite && <Field label="Email address" hint="Several people get the same rights if you put commas between their addresses."><input type="text" inputMode="email" autoComplete="off" spellCheck={false} value={email} placeholder="ana@example.com, kit@example.com" onChange={(e) => setEmail(e.target.value)} /></Field>}
      {blocks.map((b, i) => {
        const hidden = b.zones.filter((z) => !zoneName(z));
        const roles = [...known.roles.values()].filter((r) => fits(b, r.id) && (r.meta?.deprecated !== 'true' || b.roles.includes(r.id))).map((r) => ({ id: r.id, name: r.name ?? r.id, note: r.meta?.description })).sort((x, y) => x.name.localeCompare(y.name));
        const label = blocks.length > 1 ? `Right ${i + 1}` : 'Where the roles count';
        return (
          <section key={b.key} className="trust-right" aria-label={label}>
            <div className="row between wrap">
              <Segmented<Mode> label={label} value={b.mode} onChange={(mode) => change(b.key, { mode })} options={[['zones', 'Chosen domains'], ...(groups.length ? [['group', 'Domain group'] as [Mode, string]] : []), ['all', 'Whole account']]} />
              {(blocks.length > 1 || !empty) && <IconButton label={`Remove right ${i + 1}`} danger onClick={() => setBlocks((list) => list.filter((x) => x.key !== b.key))}><Trash2 size={15} /></IconButton>}
            </div>
            {b.mode === 'zones' && (zones.error ? <p className="form-error">Slopflare could not load your domains: {zones.error.message}</p> : <Pick label="Domains" items={[...seen.map((z) => ({ id: z.id, name: z.name })), ...hidden.map((z) => ({ id: z, name: 'A domain whose name is not known', note: z }))]} chosen={b.zones} onChange={(list) => change(b.key, { zones: list })} empty={zones.isPending ? 'Loading' : 'There are no domains in this account.'} />)}
            {b.mode === 'group' && <Field label="Domain group" hint="Whoever changes this group later also changes who can reach what."><select value={b.group} onChange={(e) => change(b.key, { group: e.target.value })}><option value="">Choose one</option>{groups.map((g) => <option key={g.id} value={g.id}>{g.name} ({num(g.zones.length)} {g.zones.length === 1 ? 'domain' : 'domains'})</option>)}</select></Field>}
            {b.mode === 'all' && <Warning>These roles count for everything in this account, also for domains that are added later.</Warning>}
            <Pick label="Roles" items={roles} chosen={b.roles.filter((r) => fits(b, r))} onChange={(list) => change(b.key, { roles: [...b.roles.filter((r) => !fits(b, r)), ...list] })} empty="Cloudflare lists no role for this." />
          </section>
        );
      })}
      <div className="inset trust-result" role="status" style={{ flex: 'none', maxHeight: '34vh', overflow: 'auto' }}>
        {summary.length ? <><strong>{!invite ? who : emailsIn(email).length > 1 ? 'Each of these people' : email.trim() || 'This person'} will be able to use{through}:</strong><ul className="trust-list">{summary.map((s) => <li key={s}>{s}</li>)}</ul>{complete.length < blocks.length && <span className="muted small">One right is not complete yet.</span>}</> : <span className="muted">{blocks.length ? 'Choose where and which roles. This says in words what they allow.' : 'Without a right, this group allows nothing.'}</span>}
        {around && aroundText(around, zoneName).map((t) => <p key={t} className="muted small">{t}</p>)}
      </div>
      <FormError error={error || run.error} attempt={attempt} />
    </Dialog>
  );
}

/* ---------- Inviting ---------- */

function InviteButton() {
  const account = useAccount();
  const access = useAccess();
  const [open, setOpen] = useState<Known | null>(null);
  const start = useAction(async () => {
    const { roles, places } = access.data ?? (await loadAccess(account.id));
    setOpen(know(account.id, roles, places));
  }, { needs: `${NEEDS} Read` });
  return (
    <>
      <Button kind="primary" busy={start.isPending} onClick={() => start.mutate()}>{!start.isPending && <UserPlus size={15} />} Invite member</Button>
      {open && <RightsDialog invite title="Invite members" who="This person" known={open} before={[]} verb="Invite" done="Invitation sent" empty="Choose at least one right." save={(drafts, email) => inviteAll(account.id, emailsIn(email), drafts, NEEDS)} onClose={() => setOpen(null)} />}
    </>
  );
}

/* ---------- Groups of domains ---------- */

type DomainGroup = ReturnType<typeof domainGroups>[number];

function DomainGroups() {
  const account = useAccount();
  const access = useAccess(), members = useMembers();
  const [editing, setEditing] = useState<{ group?: DomainGroup } | null>(null);
  const data = access.data, known = data && know(account.id, data.roles, data.places);
  const { zoneName } = useNames(known);
  const groups = known ? domainGroups(known).sort((a, b) => a.name.localeCompare(b.name)) : [];
  const users = (id: string) => (members.data ? usersOf(id, members.data, data!.teams) : undefined);
  const path = `/accounts/${account.id}/iam/resource_groups`;
  const remove = useAction(async (g: DomainGroup) => {
    const now = await usersNow(account.id, g.id);
    if (now.length) throw new Error(`${listed(now)} got rights for this group in the meantime, so it was not deleted.`);
    await call({ method: 'DELETE', path: `${path}/${enc(g.id)}` });
  }, { success: 'Domain group deleted', refresh: useStale(), needs: NEEDS });
  const add = <Button kind="primary" onClick={() => setEditing({})}><Plus size={15} /> Add domain group</Button>;
  return (
    <>
      <Card title={<><h2>Domain groups</h2>{groups.length > 0 && <span className="count">{num(groups.length)}</span>}</>} actions={groups.length > 0 && add}>
        <Async query={access} needs={NEEDS}>
          {() => !groups.length ? <Empty title="No domain groups yet" action={add}>Put domains that belong together into a group, for example all production domains. Then give people rights for the whole group.</Empty> : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Name</th><th>Domains</th><th>Used by</th><th><span className="sr">Actions</span></th></tr></thead>
                <tbody>{groups.map((g) => {
                  const who = users(g.id), names = g.zones.map((z) => zoneName(z) ?? 'a domain whose name is not known');
                  return (
                    <tr key={g.id}>
                      <td><div className="cell" title={g.name}>{g.name}</div></td>
                      <td><div className="break" title={names.join('\n')}>{names.slice(0, 2).join(', ')}{names.length > 2 && ` and ${names.length - 2} more`}</div></td>
                      <td className="muted"><div className="break" title={who?.join('\n')}>{!who ? (members.error ? 'Not known' : 'Loading') : who.length ? listed(who.length > 2 ? [who[0], `${who.length - 1} more`] : who) : 'Nobody'}</div></td>
                      <td className="end">
                        <IconButton label={`Edit ${g.name}`} onClick={() => setEditing({ group: g })}><Pencil size={15} /></IconButton>
                        <IconButton label={`Delete ${g.name}`} title={who?.length ? 'Still in use' : 'Delete'} danger disabled={who?.length !== 0 || remove.isPending} onClick={async () => { if (await ask({ title: `Delete the domain group ${g.name}?`, body: 'Nobody has rights through it. The domains themselves do not change.', action: 'Delete domain group' })) remove.mutate(g); }}><Trash2 size={15} /></IconButton>
                      </td>
                    </tr>
                  );
                })}</tbody>
              </table>
            </div>
          )}
        </Async>
      </Card>
      {editing && known && <DomainGroupDialog group={editing.group} taken={groups} onClose={() => setEditing(null)} />}
    </>
  );
}

function DomainGroupDialog({ group, taken, onClose }: { group?: DomainGroup; taken: DomainGroup[]; onClose: () => void }) {
  const account = useAccount();
  const zones = useZones();
  const path = `/accounts/${account.id}/iam/resource_groups`;
  const [name, setName] = useState(group?.name ?? ''), [chosen, setChosen] = useState(group?.zones ?? []);
  const [error, setError] = useState(''), [attempt, setAttempt] = useState(0);
  const here = useHere(), [looking, setLooking] = useState(false);
  const save = useAction(async ({ name, chosen }: { name: string; chosen: string[] }) => {
    const body = { name, scope: scopeFor(account.id, chosen) };
    const send = async (method: 'POST' | 'PUT', at: string) => {
      const { result } = await call<ResourceGroup | null>({ method, path: at, body });
      const id = group?.id ?? result?.id;
      const saved = id && placeOf(await get<ResourceGroup>(`${path}/${enc(id)}`), account.id);
      if (!saved || saved.all || !sameSet(saved.zones, chosen)) throw new Error('Slopflare could not confirm that Cloudflare saved exactly these domains. Look at the group in the list before you use it.');
    };
    if (!group) return send('POST', path);
    const now = placeOf(await get<ResourceGroup>(`${path}/${enc(group.id)}`), account.id);
    if (!now || now.all || !sameSet(now.zones, group.zones)) throw new Error('This group was changed elsewhere after you opened it. Close this window and open it again, so that the other change is not lost.');
    return send('PUT', `${path}/${enc(group.id)}`);
  }, { success: group ? 'Changes saved' : 'Domain group added', refresh: useStale(), needs: NEEDS, inline: true, onDone: onClose });
  const known = new Map((zones.data ?? []).map((z) => [z.id, z.name]));
  const items = [...(zones.data ?? []).map((z) => ({ id: z.id, name: z.name })), ...(group?.zones ?? []).filter((z) => !known.has(z)).map((z) => ({ id: z, name: 'A domain whose name is not known', note: z }))];
  const names = (ids: string[]) => listed(ids.map((z) => known.get(z) ?? 'a domain whose name is not known'));
  const submit = async () => {
    if (save.isPending || looking) return;
    setError('');
    setAttempt((n) => n + 1);
    if (!name.trim()) return setError('Enter a name.');
    if (taken.some((g) => g.id !== group?.id && lower(g.name) === lower(name))) return setError('There is already a group with this name.');
    if (!chosen.length) return setError('Choose at least one domain.');
    if (group && group.name === name.trim() && sameSet(group.zones, chosen)) return onClose();
    const added = chosen.filter((z) => !group?.zones.includes(z)), gone = (group?.zones ?? []).filter((z) => !chosen.includes(z));
    if (group && (added.length || gone.length)) {
      setLooking(true);
      const users = await usersNow(account.id, group.id).catch(() => undefined);
      setLooking(false);
      if (!here.current) return;
      if (users?.length !== 0 && !(await ask({
        title: 'Change what people can reach?', action: 'Save', safe: !added.length,
        body: <div className="stack tight"><p>{users ? `This group is used by ${listed(users)}.` : 'Slopflare could not check who uses this group.'}</p>{added.length > 0 && <p>They get their roles for {names(added)} too.</p>}{gone.length > 0 && <p>They lose what this group gives them for {names(gone)}.</p>}</div>,
      }))) return;
    }
    save.mutate({ name: name.trim(), chosen });
  };
  return (
    <Dialog title={group ? `Edit ${group.name}` : 'Add a domain group'} stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={submit} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending}>{looking && <Looking />}{group ? 'Save' : 'Add domain group'}</Button></>}>
      <Field label="Name"><input value={name} spellCheck={false} autoComplete="off" placeholder="Production" onChange={(e) => setName(e.target.value)} /></Field>
      <Pick label="Domains" items={items} chosen={chosen} onChange={setChosen} empty={zones.isPending ? 'Loading' : zones.error ? `Your domains could not be loaded: ${zones.error.message}` : 'There are no domains in this account.'} />
      <FormError error={error || save.error} attempt={attempt} />
    </Dialog>
  );
}
