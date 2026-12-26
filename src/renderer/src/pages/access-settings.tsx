import { ArrowUpRight, Pencil } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { AUTHENTICATORS, MFA_TIMES, sessionChoice, sessionChoices, SESSIONS, SSH_AUTHENTICATORS, timeWords } from '../lib/access-rules';
import { useAccount, useZones } from '../lib/account';
import { bridge, call, get, useAction } from '../lib/api';
import { num } from '../lib/format';
import { organizationKey, organizationPath, useOrganization, type Organization } from '../lib/organization';
import { changedSince, type Row } from '../lib/resource';
import { go } from '../lib/route';
import { ask, Async, Button, Card, CopyButton, Field, Switch } from '../ui/kit';
import { ORGANIZATION, SigningKeys } from './access-pages';
import { SwitchLine } from './access-parts';
import { ChangeDialog } from './compute-forms';

const Line = ({ title, children, control }: { title: string; children: ReactNode; control?: ReactNode }) => <div className="setting"><div className="grow"><h3>{title}</h3><p className="break">{children}</p></div>{control}</div>;
const words = (list: string[]) => (list.length < 2 ? (list[0] ?? '') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`);

/** Sends only what changed, and looks whether Cloudflare took it. Everything else, such as the look of the sign-in page, stays. */
function useSend(seen: Organization, dialog = false) {
  const account = useAccount(), path = organizationPath(account.id);
  return async (change: Row) => {
    const now = await get<Organization>(path);
    if (changedSince(seen as Row, now as Row, change, {})) throw new Error(`This was changed elsewhere after you opened it, so nothing was saved. ${dialog ? 'Close this window and open it again.' : 'It is loaded again, so look at it first.'}`);
    await call({ method: 'PATCH', path, body: change });
    const after = (await get<Organization>(path)) as Row, odd = Object.entries(change).some(([k, v]) => typeof v !== 'object' && !(v === false && !after[k]) && after[k] !== v && !(typeof v === 'string' && timeWords(v) === timeWords(after[k])));
    if (odd) throw new Error('Cloudflare did not save this as you chose. Look at it in Cloudflare.');
  };
}

type Part = 'session' | 'client' | 'mfa' | 'seats' | 'tokens' | 'closed' | null;
const SEATS: [string, string][] = [['730h', '1 month'], ['2190h', '3 months'], ['4380h', '6 months'], ['8760h', '1 year']];
/** The shortest global session is 15 minutes. */
const GLOBAL = SESSIONS.filter(([id]) => id !== '0s');

/** What counts for all applications, unless one of them says something else. */
export function AccessSettings() {
  const query = useOrganization();
  return <div className="stack"><Async query={query} rows={6} needs={ORGANIZATION}>{(o) => (o ? <Settings organization={o} /> : null)}</Async><SigningKeys /></div>;
}

function Settings({ organization: o }: { organization: Organization }) {
  const account = useAccount(), send = useSend(o), [open, setOpen] = useState<Part>(null), form = { organization: o, onClose: () => setOpen(null) };
  const quick = useAction((change: Row) => send(change), { success: 'Changes saved', refresh: [organizationKey(account.id)], needs: ORGANIZATION });
  const change = (part: Part, what: string) => <Button aria-label={`Change: ${what}`} onClick={() => setOpen(part)}><Pencil size={14} /> Change</Button>;
  const ways = ((o.mfa_config?.allowed_authenticators ?? []) as string[]).map((id) => [...AUTHENTICATORS, ...SSH_AUTHENTICATORS].find(([a]) => a === id)?.[1] ?? id), tokens = o.service_token_inactivity, free = o.deny_unmatched_requests_exempted_zone_names ?? [];
  return (
    <div className="stack">
      <Card title="Your team">
        <Line title="Team domain" control={o.auth_domain && <Button onClick={() => bridge.openExternal(`https://${o.auth_domain}`)}><ArrowUpRight size={14} /> Open the app launcher</Button>}><span className="mono">{o.auth_domain || 'Not known'}</span> {o.auth_domain && <CopyButton text={o.auth_domain} label="Copy team domain" />}</Line>
      </Card>
      <Card title="Signing in">
        <Line title="A sign-in counts for" control={change('session', 'how long a sign-in counts')}>{timeWords(o.session_duration) || '1 day'}. During this time, people open further applications without signing in again.</Line>
        <Line title="Go straight to the login" control={<Switch label="Go straight to the login" checked={!!o.auto_redirect_to_identity} disabled={quick.isPending} onChange={(on) => quick.mutate({ auto_redirect_to_identity: on })} />}>{o.auto_redirect_to_identity ? 'If there is only one login method, people go there at once.' : 'People see the page with the login methods first, also if there is only one.'}</Line>
        <Line title="Sign in with the Cloudflare client" control={change('client', 'sign-in with the Cloudflare client')}>{o.allow_authenticate_via_warp ? `Who is signed in to the client on their device opens applications without another sign-in${timeWords(o.warp_auth_session_duration) ? `, for ${timeWords(o.warp_auth_session_duration)}` : ''}.` : 'People also sign in when the client runs on their device.'} An application can say something else.</Line>
        <Line title="Second factor from Access" control={change('mfa', 'second factor')}>{!ways.length ? 'Off. Access asks for nothing besides the login method.' : `${words(ways)}. ${o.mfa_required_for_all_apps ? 'Access asks for it in all applications.' : 'Access asks for it only where an application or a policy says so.'}`}</Line>
      </Card>
      <Card title="Cleaning up">
        <Line title="Unused seats" control={change('seats', 'unused seats')}>{o.user_seat_expiration_inactive_time ? `Cloudflare frees a seat when somebody has not used it for ${timeWords(o.user_seat_expiration_inactive_time)}.` : 'Seats stay in use, and count for your bill, until somebody frees them.'}</Line>
        <Line title="Unused service tokens" control={change('tokens', 'unused service tokens')}>{tokens?.enabled ? `Cloudflare ${tokens.action === 'delete' ? 'deletes' : 'switches off'} a token that was not used for ${num(tokens.inactivity_threshold_days)} days.` : 'They keep working until they end.'}</Line>
      </Card>
      <Card title="Addresses without an application">
        <Line title={o.deny_unmatched_requests ? 'Closed for everybody' : 'Open as usual'} control={change('closed', 'addresses without an application')}>{o.deny_unmatched_requests ? `Nobody reaches an address on your domains that has no application in Access${free.length ? `, except on ${words(free)}` : ''}.` : 'Access only protects addresses that have an application. All others are open.'}</Line>
      </Card>
      <p className="small muted">The look of the sign-in page is under <button type="button" className="link" onClick={() => go('access', 'login-methods')}>Login methods</button>, and what people see when they are refused is under <button type="button" className="link" onClick={() => go('access', 'block-pages')}>Block pages</button>.</p>
      {open === 'session' && <SessionDialog {...form} />}
      {open === 'client' && <ClientDialog {...form} />}
      {open === 'mfa' && <MfaDialog {...form} />}
      {open === 'seats' && <SeatsDialog {...form} />}
      {open === 'tokens' && <TokensDialog {...form} />}
      {open === 'closed' && <ClosedDialog {...form} />}
    </div>
  );
}

interface FormProps { organization: Organization; onClose: () => void }
/** What all of these windows have in common. The organization stays as it was when the window opened. */
function useForm({ organization, onClose }: FormProps) {
  const account = useAccount(), [o] = useState(organization), send = useSend(o, true);
  return { o, send, base: { action: 'Save', success: 'Changes saved', refresh: [organizationKey(account.id)], needs: ORGANIZATION, onClose } };
}
const Choice = ({ label, hint, value, options, onChange }: { label: string; hint?: string; value: string; options: [string, string][]; onChange: (value: string) => void }) => <Field label={label} hint={hint}><select value={value} onChange={(e) => onChange(e.target.value)}>{options.map(([id, text]) => <option key={id} value={id}>{text}</option>)}</select></Field>;

function SessionDialog(props: FormProps) {
  const { o, send, base } = useForm(props), start = sessionChoice(o.session_duration, GLOBAL) || '24h', [value, setValue] = useState(start);
  return <ChangeDialog {...base} title="How long a sign-in counts" same={() => value === start} send={() => send({ session_duration: value })}><Choice label="A sign-in counts for" hint="For all applications together. An application or a policy can ask earlier." value={value} options={sessionChoices(o.session_duration, GLOBAL)} onChange={setValue} /></ChangeDialog>;
}
function ClientDialog(props: FormProps) {
  const { o, send, base } = useForm(props), start = sessionChoice(o.warp_auth_session_duration, GLOBAL) || '24h', [on, setOn] = useState(!!o.allow_authenticate_via_warp), [value, setValue] = useState(start);
  const change = { ...(on === !!o.allow_authenticate_via_warp ? {} : { allow_authenticate_via_warp: on }), ...(on && (value !== start || !o.warp_auth_session_duration) ? { warp_auth_session_duration: value } : {}) };
  return (
    <ChangeDialog {...base} title="Sign in with the Cloudflare client" same={() => !Object.keys(change).length} send={() => send(change)} sure={async () => !on || !!o.allow_authenticate_via_warp || ask({ title: 'Let the client sign people in?', body: 'Who can use an unlocked device with the client opens all applications there without another sign-in, unless an application says something else.', action: 'Save', safe: true })}>
      <SwitchLine title="Use the sign-in of the client" about="Who is signed in to the client needs no other sign-in." checked={on} onChange={setOn} />
      {on && <Choice label="Ask to sign in to the client again after" value={value} options={sessionChoices(o.warp_auth_session_duration, GLOBAL)} onChange={setValue} />}
    </ChangeDialog>
  );
}
function MfaDialog(props: FormProps) {
  const { o, send, base } = useForm(props), was = (o.mfa_config ?? {}) as Row, startWays = (was.allowed_authenticators ?? []) as string[], startTime = sessionChoice(was.session_duration, MFA_TIMES) || '24h';
  const [ways, setWays] = useState(startWays), [time, setTime] = useState(startTime), [all, setAll] = useState(!!o.mfa_required_for_all_apps), flip = (id: string) => setWays(ways.includes(id) ? ways.filter((w) => w !== id) : [...ways, id]);
  const config = JSON.stringify([ways, time]) !== JSON.stringify([startWays, startTime]), forAll = all && ways.length > 0, change = { ...(config ? { mfa_config: ways.length ? { ...was, allowed_authenticators: ways, session_duration: time } : {} } : {}), ...(forAll !== !!o.mfa_required_for_all_apps ? { mfa_required_for_all_apps: forAll } : {}) };
  return (
    <ChangeDialog {...base} title="Second factor from Access" same={() => !Object.keys(change).length} send={() => send(change)} problem={() => (forAll && ways.every((w) => SSH_AUTHENTICATORS.some(([id]) => id === w)) ? 'The YubiKey methods only work for servers over SSH. Choose another one for all applications.' : null)}
      sure={async () => (forAll && !o.mfa_required_for_all_apps ? ask({ title: 'Ask for it in all applications?', body: 'Everybody has to set up a second factor in the app launcher before they get into any application again. Tell your people first.', action: 'Save' }) : !ways.length && startWays.length ? ask({ title: 'Turn the second factor off?', body: 'Access no longer asks for one. Applications and policies that need one may refuse people.', action: 'Turn off' }) : true)}>
      <p className="muted">Access can ask for a second factor by itself, whatever the login method does. People set theirs up in the app launcher.</p>
      <div className="field" role="group" aria-label="What people can use"><span>What people can use</span><div className="checks">{[...AUTHENTICATORS, ...SSH_AUTHENTICATORS].map(([id, label]) => <label key={id}><input type="checkbox" checked={ways.includes(id)} onChange={() => flip(id)} /> {label}{SSH_AUTHENTICATORS.some(([s]) => s === id) && <span className="small muted">Only for servers over SSH</span>}</label>)}</div></div>
      {ways.length > 0 && <><Choice label="Ask for it again after" value={time} options={sessionChoices(was.session_duration, MFA_TIMES)} onChange={setTime} /><SwitchLine title="In all applications" about="An application or a policy can still turn it off for itself." checked={all} onChange={setAll} /></>}
    </ChangeDialog>
  );
}
function SeatsDialog(props: FormProps) {
  const { o, send, base } = useForm(props), start = o.user_seat_expiration_inactive_time ? sessionChoice(o.user_seat_expiration_inactive_time, SEATS) : '', [value, setValue] = useState(start || '2190h');
  return (
    <ChangeDialog {...base} title="Free unused seats" same={() => value === start} send={() => send({ user_seat_expiration_inactive_time: value })} sure={() => ask({ title: `Free seats after ${timeWords(value)}?`, body: 'Cloudflare looks once a day. People who have not signed in, and whose devices were not used, for that long lose their seat, and their devices leave your organization. With the next sign-in they take a seat again.', action: 'Save', safe: true })}>
      <Choice label="Free a seat when it was not used for" hint="It then no longer counts for your bill. This can only be turned off in Cloudflare." value={value} options={sessionChoices(o.user_seat_expiration_inactive_time, SEATS)} onChange={setValue} />
    </ChangeDialog>
  );
}
function TokensDialog(props: FormProps) {
  const { o, send, base } = useForm(props), was = o.service_token_inactivity, [on, setOn] = useState(!!was?.enabled), [action, setAction] = useState(was?.action ?? 'disable'), [days, setDays] = useState(String(was?.inactivity_threshold_days ?? 90));
  const next = { enabled: on, action, inactivity_threshold_days: Number(days) };
  return (
    <ChangeDialog {...base} title="Unused service tokens" same={() => (!on && !was?.enabled) || (!!was && JSON.stringify(next) === JSON.stringify({ enabled: was.enabled, action: was.action, inactivity_threshold_days: was.inactivity_threshold_days }))} send={() => send({ service_token_inactivity: next })} problem={() => (on && !(Number.isInteger(Number(days)) && Number(days) >= 30 && Number(days) <= 365) ? 'Enter a number of days from 30 to 365.' : null)}
      sure={async () => !on || ask({ title: `${action === 'delete' ? 'Delete' : 'Switch off'} unused tokens?`, body: `This counts for every service token of the account. A program that runs less often than every ${days} days stops working${action === 'delete' ? ', and a deleted token cannot come back. Tokens that a policy names are not deleted' : ' until you turn its token on again'}.`, action: 'Save' })}>
      <SwitchLine title="Clean up unused tokens" about="An old token that nobody misses is a way in for somebody who finds it." checked={on} onChange={setOn} />
      {on && <><Choice label="What happens to them" value={action} options={[['disable', 'Switch them off'], ['delete', 'Delete them']]} onChange={setAction} /><Field label="Days without use" hint="From 30 to 365"><input inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value)} /></Field></>}
    </ChangeDialog>
  );
}
function ClosedDialog(props: FormProps) {
  const { o, send, base } = useForm(props), zones = useZones(), start = o.deny_unmatched_requests_exempted_zone_names ?? [], [on, setOn] = useState(!!o.deny_unmatched_requests), [free, setFree] = useState(start);
  const all = [...new Set([...start, ...(zones.data ?? []).map((z) => z.name)])], shut = all.filter((z) => !free.includes(z)), changed = JSON.stringify([...free].sort()) !== JSON.stringify([...start].sort());
  const change = { ...(on === !!o.deny_unmatched_requests ? {} : { deny_unmatched_requests: on }), ...(on && changed ? { deny_unmatched_requests_exempted_zone_names: free } : {}) };
  return (
    <ChangeDialog {...base} title="Addresses without an application" same={() => !Object.keys(change).length} send={() => send(change)}
      sure={async () => !on || ask({ title: 'Close everything without an application?', body: `Every address on ${shut.length === all.length ? 'all of your domains' : words(shut) || 'your domains'} that has no application in Access is closed at once, for everybody. That includes your public websites, shops and APIs.`, action: 'Close them', typeToConfirm: 'close' })}>
      <SwitchLine title="Close addresses that have no application" about="Nobody can forget to protect something new. Public websites need an application with “Allow without sign-in”, or an exception below." checked={on} onChange={setOn} />
      {on && <div className="field" role="group" aria-label="Domains that stay open"><span>Domains that stay open</span><div className="checks">{all.map((z) => <label key={z}><input type="checkbox" checked={free.includes(z)} onChange={() => setFree(free.includes(z) ? free.filter((x) => x !== z) : [...free, z])} /> {z}</label>)}</div></div>}
    </ChangeDialog>
  );
}
