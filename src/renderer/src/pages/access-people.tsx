import { KeyRound, LogOut, Trash2, TriangleAlert, UserMinus } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { byLogin, freeBody, freed, idle, personName, seated, type Person } from '../lib/access-figures';
import { LOGIN_NAMES, timeWords } from '../lib/access-rules';
import { useAccount } from '../lib/account';
import { call, enc, get, useAction, useApi } from '../lib/api';
import { ago, country, dash, dateTime, num } from '../lib/format';
import { sessionApps, type Session } from '../lib/login-pages';
import { organizationPath, useOrganization } from '../lib/organization';
import type { Row } from '../lib/resource';
import { go } from '../lib/route';
import { Figures, Tile } from '../ui/figures';
import { ask, Async, Badge, Button, Card, Dialog, Empty, Field, FormError, IconButton, Page, SearchBox, Switch, Tabs } from '../ui/kit';
import { useResource } from '../ui/resource';
import { SignInLog } from './access-log';
import { ORGANIZATION } from './access-pages';
import { Gone, LISTS } from './access-parts';
import type { ItemProps } from './registry';

const USERS = LISTS.users, NEEDS = USERS.needs!;

/** Frees seats, and looks at the answer: Cloudflare says for each seat what it is now. */
function useFree(onDone?: () => void) {
  const account = useAccount(), { key } = useResource(USERS);
  return useAction(async (people: Person[]) => {
    const { result } = await call<Row[] | null>({ method: 'PATCH', path: `/accounts/${account.id}/access/seats`, body: freeBody(people) });
    const left = (result ?? []).filter((s) => s.access_seat || s.gateway_seat).length;
    if (left) throw new Error(`Cloudflare did not free ${left === 1 ? 'one of the seats' : `${num(left)} of the seats`}. Try it again.`);
  }, { success: (people) => (people.length === 1 ? 'Seat freed' : `${num(people.length)} seats freed`), refresh: [key, ['access-devices', account.id]], needs: NEEDS, inline: !!onDone, onDone });
}

/* ---------- Seats, above the list ---------- */

export function Seats() {
  const { query } = useResource(USERS), { data: organization } = useOrganization(), [open, setOpen] = useState(false);
  const after = organization?.user_seat_expiration_inactive_time;
  return (
    <Figures query={query} what="the seats" needs={NEEDS}>
      {({ rows, more }) => {
        const list = seated(rows), old = idle(list, 30);
        return !rows.length ? null : (
          <section className="card ac-seats">
            <b>{num(list.length)}{more && '+'}</b>
            <div><div>{list.length === 1 ? 'Seat in use' : 'Seats in use'}{old.length > 0 && <span className="muted">, {old.length === 1 ? 'one' : num(old.length)} without a sign-in for 30 days and without a device</span>}</div><p className="small muted">Your plan counts everybody with a seat, for Access and Gateway together. {after ? `Cloudflare frees a seat after ${timeWords(after)} without a sign-in and without a device in use.` : 'A seat stays in use until somebody frees it.'} <button type="button" className="link go" onClick={() => go('access', 'settings')}>{after ? 'Change this' : 'Let Cloudflare free unused ones'}</button></p></div>
            {list.length > 0 && <Button onClick={() => setOpen(true)}><UserMinus size={14} /> Free seats</Button>}
            {open && <FreeDialog people={list} onClose={() => setOpen(false)} />}
          </section>
        );
      }}
    </Figures>
  );
}

const SINCE: [string, string][] = [['0', 'Everybody with a seat'], ['30', 'Not signed in for 30 days'], ['60', 'Not signed in for 60 days'], ['90', 'Not signed in for 90 days'], ['180', 'Not signed in for half a year']];
function FreeDialog({ people: given, onClose }: { people: Person[]; onClose: () => void }) {
  const [people] = useState(given), [days, setDays] = useState('30'), [text, setText] = useState(''), [chosen, setChosen] = useState<Set<string>>(new Set()), free = useFree(onClose);
  const list = (days === '0' ? byLogin(people) : idle(people, Number(days))).filter((p) => p.seat_uid && `${p.name} ${p.email}`.toLowerCase().includes(text.trim().toLowerCase())), all = list.length > 0 && list.every((p) => chosen.has(p.id));
  const picked = people.filter((p) => chosen.has(p.id)), flip = (id: string) => { const next = new Set(chosen); if (!next.delete(id)) next.add(id); setChosen(next); };
  const submit = async () => { if (picked.length && !free.isPending && (await ask({ title: picked.length === 1 ? `Free the seat of ${personName(picked[0])}?` : `Free ${num(picked.length)} seats?`, body: freed(picked.length === 1), action: picked.length === 1 ? 'Free seat' : 'Free seats' }))) free.mutate(picked); };
  return (
    <Dialog wide title="Free seats" stay={free.isPending} onClose={() => { if (!free.isPending) onClose(); }} onSubmit={submit} footer={<><Button disabled={free.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={free.isPending} disabled={!picked.length}>{picked.length ? `Free ${picked.length === 1 ? 'one seat' : `${num(picked.length)} seats`}` : 'Free seats'}</Button></>}>
      <p className="muted">{freed(false)}</p>
      <div className="row wrap"><Field label="Show"><select value={days} onChange={(e) => setDays(e.target.value)}>{SINCE.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field><span className="grow" /><SearchBox value={text} onChange={setText} placeholder="Filter people" /></div>
      {!list.length ? <Empty title="Nobody matches">{days !== '0' && !text ? 'Everybody with a seat signed in lately, or has a registered device.' : 'Choose something else above.'}</Empty> : (
        <div className="ac-pick" role="group" aria-label="People">
          <label><input type="checkbox" checked={all} onChange={() => { const next = new Set(chosen); for (const p of list) if (all) next.delete(p.id); else next.add(p.id); setChosen(next); }} /> <span>All {num(list.length)} of them</span><span className="small muted">Last sign-in</span></label>
          {list.map((p) => <label key={p.id}><input type="checkbox" checked={chosen.has(p.id)} onChange={() => flip(p.id)} /> <span>{personName(p)}{p.name && <span className="muted"> {p.email}</span>}</span><span className="small muted">{p.last_successful_login ? ago(p.last_successful_login) : 'Never'}{!!p.active_device_count && `, ${p.active_device_count === 1 ? 'one device' : `${num(p.active_device_count)} devices`}`}</span></label>)}
        </div>
      )}
      <p className="small muted">{days === '0' ? 'A device can use Gateway every day although nobody signed in for a long time.' : 'People with a registered device are left out. It can use Gateway every day without another sign-in.'}</p>
      <FormError error={free.error} attempt={free.submittedAt} />
    </Dialog>
  );
}

/* ---------- One person ---------- */

type Tab = 'overview' | 'sign-ins' | 'identity';
const TABS: [Tab, string][] = [['overview', 'Overview'], ['sign-ins', 'Sign-ins'], ['identity', 'Devices and identity']];

export function PersonPage({ id, tab: at }: ItemProps) {
  const account = useAccount(), { key, query } = useResource(USERS), person = query.data?.rows.find((r) => r.id === id) as Person | undefined, tab = TABS.find(([t]) => t === at)?.[0] ?? 'overview';
  const [ending, setEnding] = useState(false), free = useFree(), seat = person?.access_seat || person?.gateway_seat, back = { label: 'Users', onClick: () => go('access', 'users') };
  if (!person) return <Page title={query.data ? 'User' : '\u00a0'} back={back}><Async query={query} bare needs={NEEDS}>{() => <Card><Gone what="user" list="users" /></Card>}</Async></Page>;
  const askFree = async () => { if (await ask({ title: `Free the seat of ${personName(person)}?`, body: freed(true), action: 'Free seat' })) free.mutate([person]); };
  return (
    <Page back={back} title={personName(person)} sub={person.name ? person.email : seat ? 'Uses a seat of your plan' : 'Uses no seat'} part={TABS.find(([t]) => t === at)?.[1]} actions={<>{seat && person.seat_uid && <Button busy={free.isPending} onClick={askFree}><UserMinus size={14} /> Free the seat</Button>}{person.email && <Button onClick={() => setEnding(true)}><LogOut size={14} /> Sign out everywhere</Button>}</>}>
      <Tabs tabs={TABS} value={tab} onChange={(t) => go('access', 'users', id, t)} />
      {tab === 'overview' ? <PersonOverview person={person} /> : tab === 'sign-ins' ? (person.email ? <SignInLog email={person.email} /> : <Card><Empty title="No email address is known">The log can only be searched by address.</Empty></Card>) : <Identity person={person} />}
      {ending && person.email && <EndDialog email={person.email} refresh={[key, ['access-sessions', account.id, id]]} onClose={() => setEnding(false)} />}
    </Page>
  );
}

const time = (seconds?: number) => (seconds ? dateTime(new Date(seconds * 1000).toISOString()) : dash);

function PersonOverview({ person }: { person: Person }) {
  const account = useAccount(), sessions = useApi(['access-sessions', account.id, person.id], async () => (await get<Session[] | null>(`/accounts/${account.id}/access/users/${enc(person.id)}/active_sessions`)) ?? []);
  const seat = person.access_seat && person.gateway_seat ? 'For Access and Gateway' : person.access_seat ? 'For Access' : person.gateway_seat ? 'For Gateway' : 'Takes one with the next sign-in';
  return (
    <div className="stack">
      <div className="tiles">
        <Tile label="Seat" value={person.access_seat || person.gateway_seat ? 'In use' : 'None'} note={seat} />
        <Tile label="Last sign-in" value={person.last_successful_login ? ago(person.last_successful_login) : 'Never'} note={person.last_successful_login ? dateTime(person.last_successful_login) : 'Since the user was added'} />
        <Tile label="Signed in now" value={sessions.data ? num(sessions.data.length) : dash} note={sessions.data?.length === 1 ? 'One session is still valid' : 'Sessions that are still valid'} />
        <Tile label="Devices" value={num(person.active_device_count)} note="With the Cloudflare client" />
      </div>
      <Card title="Sign-ins that are still valid">
        <Async query={sessions} rows={2} needs={NEEDS}>
          {(list) => !list.length ? <Empty title="Not signed in anywhere">{person.last_successful_login ? `The last sign-in was ${ago(person.last_successful_login)}.` : 'This person has not signed in yet.'}</Empty> : (
            <div className="table-wrap"><table>
              <thead><tr><th>Applications</th><th>Signed in</th><th>Valid until</th></tr></thead>
              <tbody>{list.map((s, i) => <tr key={i}><td>{sessionApps(s).join(', ') || dash}</td><td className="muted">{time(s.metadata?.iat)}</td><td className="muted">{time(s.expiration ?? s.metadata?.expires)}</td></tr>)}</tbody>
            </table></div>
          )}
        </Async>
      </Card>
    </div>
  );
}

interface Passkey { id: string; name?: string; created_at?: string; last_used_at?: string }
interface Seen { email?: string; ip?: string; iat?: number; geo?: { country?: string }; idp?: { type?: string }; is_warp?: boolean; is_gateway?: boolean; groups?: (string | { name?: string; id?: string })[]; passkeys?: Passkey[] | null }
interface Registration { id: string; last_seen_at?: string; created_at?: string; revoked_at?: string | null; device?: { name?: string; client_version?: string } }

/** What the login method said at the last sign-in. Policies decide with exactly this. */
function Identity({ person }: { person: Person }) {
  const account = useAccount(), path = `/accounts/${account.id}/access/users/${enc(person.id)}`, key = ['access-identity', account.id, person.id];
  const seen = useApi(key, () => get<Seen | null>(`${path}/last_seen_identity`)), devices = useApi(['access-devices', account.id, person.id], async () => (await get<Registration[] | null>(`/accounts/${account.id}/devices/registrations`, { 'user.id': person.id, per_page: 50 })) ?? []);
  const remove = useAction((id: string) => call({ method: 'DELETE', path: `${path}/passkeys/${enc(id)}` }), { success: 'Passkey deleted', refresh: [key], needs: NEEDS });
  const fact = (label: string, value: ReactNode) => <div><span className="muted">{label}</span><span>{value || dash}</span></div>;
  return (
    <div className="stack">
      <Card title="Devices">
        <Async query={devices} rows={2} needs="Zero Trust">
          {(list) => !list.length ? <Empty title="No device">Devices with the Cloudflare client appear here after this person has signed in to it.</Empty> : (
            <div className="table-wrap"><table>
              <thead><tr><th>Device</th><th>Client</th><th>Last seen</th><th>Joined</th></tr></thead>
              <tbody>{list.map((d) => <tr key={d.id}><td><div className="cell">{d.device?.name || d.id}</div></td><td>{d.device?.client_version || dash}</td><td title={dateTime(d.last_seen_at)}>{d.revoked_at ? <Badge status="revoked" /> : ago(d.last_seen_at)}</td><td title={dateTime(d.created_at)}>{ago(d.created_at)}</td></tr>)}</tbody>
            </table></div>
          )}
        </Async>
      </Card>
      <Card title="At the last sign-in">
        <Async query={seen} rows={2} needs={NEEDS}>
          {(s) => !s ? <Empty title="Nothing is known yet">This person has not signed in yet.</Empty> : (
            <>
              <div className="trust-facts">
                {fact('When', time(s.iat))}{fact('Login method', s.idp?.type && (LOGIN_NAMES[s.idp.type] ?? s.idp.type))}{fact('Country', s.geo?.country && country(s.geo.country))}{fact('IP address', s.ip && <span className="mono">{s.ip}</span>)}{fact('Cloudflare client', s.is_gateway ? 'On, in your organization' : s.is_warp ? 'On' : 'Off')}
                <p className="small muted">Policies look at the country, address and device again with every request. The groups below stay as they are until the next sign-in.</p>
              </div>
              <div className="ac-pad"><h3 className="trust-head">Groups from the login method</h3>{s.groups?.length ? <div className="ac-extras">{s.groups.map((g, i) => <span key={i} className="tag plain">{typeof g === 'string' ? g : g.name || g.id}</span>)}</div> : <p className="small muted">None were passed on.</p>}</div>
            </>
          )}
        </Async>
      </Card>
      {!!seen.data?.passkeys?.length && (
        <Card title="Passkeys">
          {seen.data.passkeys.map((p) => <div key={p.id} className="setting"><div className="grow"><h3><KeyRound size={14} /> {p.name || 'Passkey'}</h3><p>Added {ago(p.created_at)}{p.last_used_at && `, last used ${ago(p.last_used_at)}`}</p></div><IconButton danger label={`Delete the passkey ${p.name || p.id}`} disabled={remove.isPending} onClick={async () => { if (await ask({ title: `Delete the passkey ${p.name || ''}?`.replace(' ?', '?'), body: `${personName(person)} can no longer sign in with it. Do this if a device was lost. Without another way to sign in, this person is locked out until a new passkey is set up.`, action: 'Delete passkey' })) remove.mutate(p.id); }}><Trash2 size={15} /></IconButton></div>)}
        </Card>
      )}
    </div>
  );
}

function EndDialog({ email, refresh, onClose }: { email: string; refresh: unknown[][]; onClose: () => void }) {
  const account = useAccount();
  const [devices, setDevices] = useState(false);
  const end = useAction(async () => {
    const { result } = await call<boolean>({ method: 'POST', path: `${organizationPath(account.id)}/revoke_user`, body: { email, ...(devices ? { devices: true } : {}) } });
    if ((result as unknown) === false) throw new Error('Cloudflare did not end the sessions of this person. Try it again.');
  }, { success: `${email} is signed out everywhere`, refresh, needs: ORGANIZATION, inline: true, onDone: onClose });
  return (
    <Dialog title={`Sign out ${email} everywhere?`} stay={end.isPending} onClose={() => { if (!end.isPending) onClose(); }} onSubmit={() => end.mutate()} footer={<><Button disabled={end.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="danger" busy={end.isPending}>Sign out</Button></>}>
      <p className="muted">This person has to sign in again in every application. Unsaved work there can be lost. The seat stays in use.</p>
      <div className="trust-warn"><TriangleAlert size={16} /><div>They can sign in again after about a minute, as long as a policy lets them in. To keep somebody out, block their account at your login method first, or change the policies.</div></div>
      <div className="row between"><div><div>Also disconnect their devices</div><div className="small muted">Every device of this person has to join your organization again before it reaches private networks.</div></div><Switch label="Also disconnect their devices" checked={devices} onChange={setDevices} /></div>
      <FormError error={end.error} />
    </Dialog>
  );
}
