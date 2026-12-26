import { ArrowUpRight, Info, Pencil } from 'lucide-react';
import { useState } from 'react';
import { useAccount, useAccounts } from '../lib/account';
import { accountBody, accountNameProblem, accountSaved, changedMeanwhile, contactProblem, LIMITS, profileBody, profileOf, sortMemberships, withoutSecondFactor, type AccountChange, type AccountDetails, type Membership, type Profile, type User } from '../lib/account-settings';
import { bridge, call, enc, get, getAll, useAction, useApi } from '../lib/api';
import { country, dash, dateTime, num } from '../lib/format';
import type { Member } from '../lib/members';
import { go } from '../lib/route';
import { ask, Async, Badge, Button, Card, CopyButton, Empty, Field, Page, Segmented, Switch } from '../ui/kit';
import { EditDialog, Setting } from './media-parts';
import { useAppToken, Warning } from './token-data';
import './moving.css';

const NEEDS = 'Account Settings';
const PARTS: [string, string][] = [['settings', 'This account'], ['profile', 'Your profile']];

export function AccountSettings({ tab }: { tab?: string }) {
  const shown = PARTS.some(([id]) => id === tab) ? tab! : 'settings';
  return (
    <Page title="Account settings" part={tab && PARTS.find(([id]) => id === shown)![1]}>
      <Segmented label="Show" value={shown} onChange={(id) => go('account', id)} options={PARTS} />
      {shown === 'profile' ? <ProfilePart /> : <AccountPart />}
    </Page>
  );
}

/* ---------- This account ---------- */

const KIND: Record<string, string> = { standard: 'Standard', enterprise: 'Enterprise' };
const people = (list: Member[]) => { const names = list.map((m) => m.user?.email || m.email || m.id); return names.length > 4 ? `${names.slice(0, 3).join(', ')} and ${num(names.length - 3)} more` : names.join(', '); };

function AccountPart() {
  const { id } = useAccount(), path = `/accounts/${id}`, key = ['account-details', id], refresh = [key, ['accounts']];
  const query = useApi(key, () => get<AccountDetails>(path)), [editing, setEditing] = useState<'name' | 'contact' | null>(null);
  const members = useApi(['member-list', id], () => getAll<Member>(`${path}/members`)), me = useApi(['me'], () => get<User>('/user').catch(() => null));
  const seen = query.data, required = !!seen?.settings?.enforce_twofactor;
  /** Reads the account again, because Cloudflare replaces its settings as a whole. */
  const write = async (from: AccountDetails, change: AccountChange) => {
    const now = await get<AccountDetails>(path);
    if (changedMeanwhile(from, now, change)) throw new Error(`This was changed elsewhere after you opened it, so nothing was saved. ${change.enforce_twofactor === undefined ? 'Close this window and open it again to see the new value.' : 'It is loaded again, so look at it first.'}`);
    const { result } = await call<AccountDetails | null>({ method: 'PUT', path, body: accountBody(now, change) });
    if (!accountSaved(result, change)) throw new Error('Cloudflare answered, but kept the old value. Your role in this account may not allow the change.');
  };
  const secure = useAction((on: boolean) => write(seen!, { enforce_twofactor: on }), { success: (on) => (on ? 'Two-factor sign-in is required now' : 'Two-factor sign-in is not required any more'), refresh, needs: NEEDS });
  const askSecure = async (on: boolean) => {
    const open = members.data && withoutSecondFactor(members.data), self = !!me.data && me.data.two_factor_authentication_enabled === false;
    const body = !on ? <p>Members can then sign in with their password alone. Whoever learns a password gets in.</p> : (
      <div className="stack tight">
        {self && <Warning bad>You have no two-factor sign-in yourself. Set it up in your Cloudflare profile first, or you may lock yourself out.</Warning>}
        <p>Everybody who works in this account needs a second step to sign in then. New members have to set it up before they can join.</p>
        {open ? <p>{open.length ? `${open.length === 1 ? 'This member does' : 'These members do'} not have it yet, and may be locked out until then: ${people(open)}.` : 'All members have it already.'}</p> : <p>Slopflare could not check who does not have it yet.</p>}
      </div>
    );
    if (await ask({ title: on ? 'Require two-factor sign-in?' : 'Stop requiring two-factor sign-in?', body, action: on ? 'Require it' : 'Stop requiring it', safe: on && !self && open?.length === 0 })) secure.mutate(on);
  };
  return (
    <Async query={query} bare needs={NEEDS}>
      {(a) => {
        const contact = a.settings?.abuse_contact_email, open = members.data && withoutSecondFactor(members.data).length;
        return (
          <div className="stack">
            <Card title="Account">
              <Setting title="Name" action={<Button onClick={() => setEditing('name')}><Pencil size={14} /> Rename</Button>}>{a.name}</Setting>
              <Setting title="Account ID" action={<CopyButton text={a.id} label="Copy account ID" />}><span className="mono">{a.id}</span></Setting>
              <Setting title="Kind">{KIND[a.type ?? ''] ?? a.type ?? dash}{a.created_on && `, created on ${dateTime(a.created_on)}`}</Setting>
              {a.managed_by?.parent_org_name && <Setting title="Organization">{a.managed_by.parent_org_name}</Setting>}
            </Card>
            <Card title="Safety">
              <Setting title="Require two-factor sign-in" action={<Switch label="Require two-factor sign-in" checked={required} disabled={secure.isPending} onChange={askSecure} />}>
                Every member needs a second step beside the password, such as a code from an app. {open === undefined ? '' : open ? <button type="button" className="link go" onClick={() => go('members')}>{open === 1 ? '1 member does not have it yet' : `${num(open)} members do not have it yet`}</button> : 'All members have it.'}
              </Setting>
              <Setting title="Contact for reports of abuse" action={<Button onClick={() => setEditing('contact')}><Pencil size={14} /> {contact ? 'Change' : 'Add'}</Button>}>{contact || 'Not set. Cloudflare writes to one of the Super Administrators if somebody reports a website of this account.'}</Setting>
            </Card>
            {editing === 'name' && <NameDialog account={a} write={write} refresh={refresh} onClose={() => setEditing(null)} />}
            {editing === 'contact' && <ContactDialog account={a} write={write} refresh={refresh} onClose={() => setEditing(null)} />}
          </div>
        );
      }}
    </Async>
  );
}

interface EditProps { account: AccountDetails; write: (from: AccountDetails, change: AccountChange) => Promise<void>; refresh: unknown[][]; onClose: () => void }

function NameDialog({ account: given, write, refresh, onClose }: EditProps) {
  // As it was when the window opened.
  const [account] = useState(given), [name, setName] = useState(given.name);
  return (
    <EditDialog title="Rename the account" action="Rename" needs={NEEDS} success="Account renamed" refresh={refresh} onClose={onClose} problem={() => accountNameProblem(name)} body={() => (name.trim() === account.name ? null : name.trim())} save={(to) => write(account, { name: to })}>
      <Field label="Name" hint="All members see it. Your domains and addresses do not change."><input value={name} spellCheck={false} onChange={(e) => setName(e.target.value)} /></Field>
    </EditDialog>
  );
}
function ContactDialog({ account: given, write, refresh, onClose }: EditProps) {
  const [account] = useState(given), old = account.settings?.abuse_contact_email ?? '', [email, setEmail] = useState(old);
  return (
    <EditDialog title="Contact for reports of abuse" action="Save" needs={NEEDS} success="Contact saved" refresh={refresh} onClose={onClose} problem={() => contactProblem(email)} body={() => (email.trim() === old ? null : email.trim())} save={(to) => write(account, { abuse_contact_email: to })}>
      <Field label="Email address" hint="Cloudflare writes there when somebody reports a website of this account, for example for spam or fraud. Without one, a Super Administrator gets the mail."><input type="text" inputMode="email" autoComplete="off" spellCheck={false} value={email} placeholder="abuse@example.com" onChange={(e) => setEmail(e.target.value)} /></Field>
    </EditDialog>
  );
}

/* ---------- The person ---------- */

const PROFILE = 'https://dash.cloudflare.com/profile';

function ProfilePart() {
  const app = useAppToken(), shared = app?.owner === 'account';
  if (app === undefined) return <Async query={{ data: undefined, error: null, refetch: () => {} }} bare>{() => null}</Async>;
  if (shared) return (
    <Card>
      <Empty title="Slopflare uses a token of the account" action={<Button kind="primary" onClick={() => bridge.openExternal(PROFILE)}><ArrowUpRight size={14} /> Open your profile in Cloudflare</Button>}>Such a token belongs to nobody, so it cannot see your profile and your invitations. With a token of your own, they are here.</Empty>
    </Card>
  );
  return <div className="stack"><Accounts /><Person /></div>;
}

function Person() {
  const key = ['user-details'], query = useApi(key, () => get<User>('/user')), [editing, setEditing] = useState(false);
  return (
    <Card title="You" actions={<><Button onClick={() => bridge.openExternal(PROFILE)}><ArrowUpRight size={14} /> Email, password and sign-in</Button>{query.data && <Button onClick={() => setEditing(true)}><Pencil size={14} /> Edit</Button>}</>}>
      <Async query={query} needs="User Details">
        {(u) => {
          const p = profileOf(u);
          return (
            <>
              <div className="card-body">
                <dl className="kv-list">
                  <dt>Name</dt><dd>{[p.first_name, p.last_name].filter(Boolean).join(' ') || dash}</dd>
                  <dt>Email</dt><dd>{u.email ?? dash}</dd>
                  <dt>Phone</dt><dd>{p.telephone || dash}</dd>
                  <dt>Country</dt><dd>{p.country ? (/^[A-Z]{2}$/.test(p.country) ? country(p.country) : p.country) : dash}{p.zipcode && `, ${p.zipcode}`}</dd>
                  <dt>Two-factor sign-in</dt><dd>{u.two_factor_authentication_enabled === undefined ? 'Not known' : <Badge status={u.two_factor_authentication_enabled ? 'on' : 'warning'} label={u.two_factor_authentication_enabled ? 'On' : 'Off'} />}</dd>
                </dl>
              </div>
              {editing && <ProfileDialog old={p} refresh={[key, ['me']]} onClose={() => setEditing(false)} />}
            </>
          );
        }}
      </Async>
    </Card>
  );
}

function ProfileDialog({ old: given, refresh, onClose }: { old: Profile; refresh: unknown[][]; onClose: () => void }) {
  const [old] = useState(given), [form, setForm] = useState(given);
  const input = (key: keyof Profile, label: string, hint?: string) => <Field label={label} hint={hint}><input value={form[key]} maxLength={LIMITS[key]} spellCheck={false} onChange={(e) => setForm((f) => ({ ...f, [key]: e.target.value }))} /></Field>;
  const code = form.country.trim();
  return (
    <EditDialog title="Edit your profile" action="Save" needs="User Details" success="Profile saved" refresh={refresh} onClose={onClose} problem={() => null} body={() => profileBody(form, old)} save={async (body) => {
      const now = profileOf(await get<User>('/user'));
      if ((Object.keys(body) as (keyof Profile)[]).some((k) => now[k] !== old[k])) throw new Error('Your profile was changed elsewhere after you opened this, so nothing was saved. Close this window and open it again to see the new values.');
      await call({ method: 'PATCH', path: '/user', body });
    }}>
      <div className="mv-pair">{input('first_name', 'First name')}{input('last_name', 'Last name')}</div>
      {input('telephone', 'Phone')}
      <div className="mv-pair">{input('country', 'Country', /^[A-Z]{2}$/.test(code) ? country(code) : 'Two capital letters, such as DE or LK')}{input('zipcode', 'Postal code')}</div>
    </EditDialog>
  );
}

function Accounts() {
  const here = useAccount(), { accounts, choose } = useAccounts(), key = ['memberships'], refresh = [key, ['accounts']], needs = 'Memberships';
  const query = useApi(key, async () => sortMemberships(await getAll<Membership>('/memberships')));
  const answer = useAction(({ m, yes }: { m: Membership; yes: boolean }) => call({ method: 'PUT', path: `/memberships/${enc(m.id)}`, body: { status: yes ? 'accepted' : 'rejected' } }), { success: ({ m, yes }) => (yes ? `You are now a member of ${m.account?.name}` : 'Invitation rejected'), refresh, needs });
  const quit = useAction((m: Membership) => call({ method: 'DELETE', path: `/memberships/${enc(m.id)}` }), { success: (m) => `You left ${m.account?.name}`, refresh, needs });
  const name = (m: Membership) => m.account?.name ?? 'an account without a name';
  const reject = async (m: Membership) => { if (await ask({ title: `Reject the invitation to ${name(m)}?`, body: 'To join later, somebody has to invite you again.', action: 'Reject invitation' })) answer.mutate({ m, yes: false }); };
  const askQuit = async (m: Membership) => {
    const current = m.account?.id === here.id;
    if (await ask({ title: `Leave ${name(m)}?`, body: <div className="stack tight">{current && <Warning bad>This is the account that you have open in Slopflare. The app loses access to it too.</Warning>}<p>You lose access to everything in this account at once. Only somebody who can manage its members can invite you again. If you are the last one who can, nobody will be able to manage it.</p></div>, action: 'Leave account', typeToConfirm: name(m).length <= 40 ? name(m) : 'leave' })) quit.mutate(m);
  };
  const waiting = query.data?.filter((m) => m.status === 'pending').length ?? 0, busy = answer.isPending || quit.isPending;
  return (
    <>
      {waiting > 0 && <div className="note-box" role="status"><Info size={16} /><div>{waiting === 1 ? 'You are invited to an account. Look below whether you know it.' : `You are invited to ${num(waiting)} accounts. Look below whether you know them.`}</div></div>}
      <Card title={<><h2>Your accounts</h2>{!!query.data?.length && <span className="count">{num(query.data.length)}</span>}</>}>
        <Async query={query} needs={needs} rows={3}>
          {(list) => !list.length ? <Empty title="No accounts">Accounts that you belong to appear here.</Empty> : (
            <div className="table-wrap">
              <table>
                <thead><tr><th>Account</th><th>Your roles</th><th>Status</th><th><span className="sr">Actions</span></th></tr></thead>
                <tbody>
                  {list.map((m) => {
                    const pending = m.status === 'pending', id = m.account?.id;
                    return (
                      <tr key={m.id}>
                        <td><div className="cell">{pending || !id || id === here.id || !accounts.some((a) => a.id === id) ? name(m) : <button type="button" className="link" title="Open this account" onClick={() => { choose(id); go('home'); }}>{name(m)}</button>}</div>{id === here.id && <div className="small faint">Open now</div>}</td>
                        <td><div className="cell" title={m.roles?.join('\n')}>{m.roles?.join(', ') || dash}</div></td>
                        <td><Badge status={m.status ?? 'unknown'} label={pending ? 'Invited' : m.status === 'accepted' ? 'Member' : undefined} /></td>
                        <td className="end">{pending ? <span className="row tk-answer"><Button disabled={busy} aria-label={`Reject the invitation to ${name(m)}`} onClick={() => reject(m)}>Reject</Button><Button kind="primary" disabled={busy} aria-label={`Accept the invitation to ${name(m)}`} onClick={() => answer.mutate({ m, yes: true })}>Accept</Button></span> : <Button disabled={busy} aria-label={`Leave ${name(m)}`} onClick={() => askQuit(m)}>Leave</Button>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Async>
      </Card>
    </>
  );
}
