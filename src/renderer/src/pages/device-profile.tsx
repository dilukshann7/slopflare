import { ChevronRight, Pencil, Plus, RotateCcw, Trash2, TriangleAlert } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { useAccount } from '../lib/account';
import { useOpened } from '../lib/careful';
import { call, CfError, enc, get, useAction, useApi } from '../lib/api';
import { changes, DEFAULT_ENTRIES, domainEffects, domainProblem, effects, entriesBody, entryOf, entryProblem, fallbackBody, modeLabel, modeOf, MODES, nameOf, names, openWay, placeOf, PROTOCOLS, sameList, span, unreached, wayOf, type Effect, type Entry, type Fallback, type Profile, type Way } from '../lib/device-profile';
import { num } from '../lib/format';
import { leave, useLeaveGuard } from '../lib/leave';
import { useOrganization } from '../lib/organization';
import { editBody, type Row } from '../lib/resource';
import { go } from '../lib/route';
import { SECTIONS } from '../data/resources';
import { ask, Async, Button, Card, Empty, Field, FormError, IconButton, Page, SearchBox, Switch, Tabs } from '../ui/kit';
import { FormDialog, useResource } from '../ui/resource';
import { ChangeDialog } from './compute-forms';
import type { ItemProps } from './registry';
import { Gone, Line, NEEDS, PROFILES } from './zt-gateway-parts';

const DEFAULT = 'default';
const pathOf = (account: string, id: string) => `/accounts/${account}/devices/policy${id === DEFAULT ? '' : `/${enc(id)}`}`;
const profileKey = (account: string, id: string) => ['device-profile', account, id];
const useProfile = (id: string) => { const account = useAccount(); return useApi(profileKey(account.id, id), () => get<Profile>(pathOf(account.id, id))); };
/** The devices look for new settings from time to time. */
const SOON = 'It can take 10 minutes until all devices know it.';

/** Changes single settings. Cloudflare leaves the others as they are. */
function useSaveProfile(id: string, seen: Profile, success = 'Changes saved', options: { inline?: boolean } = {}) {
  const account = useAccount(), path = pathOf(account.id, id), { key } = useResource(PROFILES);
  return useAction(async (change: Row) => {
    const now = await get<Profile>(path), text = (v: unknown) => JSON.stringify(v ?? null);
    if (Object.keys(change).some((k) => text(now[k]) !== text(seen[k]))) throw new Error(`This was changed elsewhere after you opened it, so nothing was saved. ${options.inline ? 'Close this window and open it again.' : 'It is loaded again, so look at it first.'}`);
    await call({ method: 'PATCH', path, body: change });
    const after = await get<Profile>(path), odd = Object.entries(change).some(([k, v]) => typeof v !== 'object' && !(!v && !after[k]) && after[k] !== v);
    if (odd) throw new Error('Cloudflare did not save this as you chose. Your plan may leave it out. Look at it in Cloudflare.');
  }, { success, refresh: [profileKey(account.id, id), key], needs: NEEDS, ...options });
}

/** Stands above the list, because the list has only the profiles that somebody made. */
export function DefaultProfile() {
  const query = useProfile(DEFAULT), p = query.data;
  return (
    <section className="card"><div className="setting"><div className="grow"><h3><button type="button" className="link" onClick={() => go('devices', 'profiles', DEFAULT)}>Default profile</button></h3><p>{p ? `For every device that none of the profiles below fits. ${modeLabel(modeOf(p))}. ${p.switch_locked ? 'People cannot turn the client off.' : 'People can turn the client off.'}` : query.error ? `It could not be loaded. ${query.error.message}` : 'For every device that none of the profiles below fits.'}</p></div><Button onClick={() => go('devices', 'profiles', DEFAULT)}>Open <ChevronRight size={14} /></Button></div></section>
  );
}

/* ---------- The page ---------- */

type Tab = 'settings' | 'split-tunnels' | 'local-domains';
const TABS: [Tab, string][] = [['settings', 'Settings'], ['split-tunnels', 'Split tunnels'], ['local-domains', 'Local domains']];

export function ProfilePage({ id, tab: at }: ItemProps) {
  const account = useAccount(), query = useProfile(id), p = query.data, own = id !== DEFAULT, { key } = useResource(PROFILES), [editing, setEditing] = useState<Profile | null>(null), tab = TABS.find(([t]) => t === at)?.[0] ?? 'settings', back = { label: 'Device profiles', onClick: () => go('devices', 'profiles') };
  const refresh = [profileKey(account.id, id), key], path = pathOf(account.id, id);
  const turn = useAction((on: boolean) => call({ method: 'PATCH', path, body: { enabled: on } }), { success: (on) => (on ? 'Profile turned on' : 'Profile turned off'), refresh, needs: NEEDS });
  const remove = useAction(() => call({ method: 'DELETE', path }), { success: 'Profile deleted', refresh: [key], needs: NEEDS, onDone: () => leave(['devices', 'profiles', id], 'devices', 'profiles') });
  if (query.error instanceof CfError && query.error.status === 404) return <Page title="Device profile" back={back}><Gone what="profile" to={['devices', 'profiles']} /></Page>;
  return (
    <Page
      title={p ? (own ? nameOf(p) : 'Default profile') : '\u00a0'} back={back} part={TABS.find(([t]) => t === at)?.[1]} sub={p && (own ? `${p.enabled === false ? 'Off. ' : ''}${p.description || `Place ${p.precedence ?? 0} in the order`}` : 'For every device that no other profile fits')}
      actions={p && own && <><Button busy={turn.isPending} onClick={async () => { const on = p.enabled === false; if (await ask({ title: `${on ? 'Turn on' : 'Turn off'} ${nameOf(p)}?`, body: on ? `Devices that fit get these settings and lose their connection for a moment. ${SOON}` : `Its devices get the next profile that fits, or the default one. ${SOON}`, action: on ? 'Turn on' : 'Turn off', safe: on })) turn.mutate(on); }}>{p.enabled === false ? 'Turn on' : 'Turn off'}</Button><Button busy={remove.isPending} onClick={async () => { if (await ask({ title: `Delete ${nameOf(p)}?`, body: `Its settings, split tunnels and local domains are lost. ${PROFILES.remove!.warning as string}`, action: 'Delete profile', typeToConfirm: nameOf(p).length <= 40 ? nameOf(p) : 'delete' })) remove.mutate(); }}><Trash2 size={14} /> Delete</Button><Button kind="primary" onClick={() => setEditing(p)}><Pencil size={14} /> Edit profile</Button></>}
    >
      <Tabs tabs={TABS} value={tab} onChange={(t) => go('devices', 'profiles', id, t)} />
      <Async query={query} bare needs={NEEDS} rows={8}>
        {(profile) => (
          <div className="stack">
            {own && tab === 'settings' && <Card title="Which devices" pad><p className="mono break" style={{ userSelect: 'text' }}>{profile.match || 'Nothing is entered, so it fits no device.'}</p><p className="small muted" style={{ marginTop: 6 }}>Of all profiles that fit, a device gets the one with the lowest number. This one has {num(profile.precedence ?? 0)}.</p></Card>}
            {tab === 'settings' ? <Settings id={id} profile={profile} /> : tab === 'split-tunnels' ? <SplitTunnels id={id} profile={profile} /> : <LocalDomains id={id} profile={profile} />}
          </div>
        )}
      </Async>
      {editing && <FormDialog title={`Edit ${nameOf(editing)}`} action="Save" mode="edit" fields={PROFILES.fields!} row={editing} body={(form) => editBody(PROFILES.fields!, form, editing, PROFILES.edit!)} confirm={(body) => (body.match !== undefined || body.precedence !== undefined ? `Devices can get another profile then, and lose their connection for a moment. ${SOON}` : undefined)} send={async (body) => { await editSend(path, editing, body as Row); setEditing(null); await Promise.all([query.refetch()]); }} onClose={() => setEditing(null)} />}
    </Page>
  );
}
async function editSend(path: string, seen: Profile, body: Row) {
  const now = await get<Profile>(path);
  if (Object.keys(body).some((k) => JSON.stringify(now[k] ?? null) !== JSON.stringify(seen[k] ?? null))) throw new Error('This profile was changed elsewhere after you opened it. Close this window and open it again.');
  await call({ method: 'PATCH', path, body });
}

/* ---------- Settings ---------- */

type Part = 'mode' | 'auto' | 'captive' | 'support' | 'lan' | 'suffixes' | null;
function Settings({ id, profile: p }: { id: string; profile: Profile }) {
  const save = useSaveProfile(id, p), [open, setOpen] = useState<Part>(null), form = { id, profile: p, onClose: () => setOpen(null) }, mode = modeOf(p), excludes = wayOf(p.exclude, p.include) === 'exclude';
  const change = (part: Part, what: string) => <Button aria-label={`Change: ${what}`} onClick={() => setOpen(part)}><Pencil size={14} /> Change</Button>;
  const flip = (name: string, title: string, about: ReactNode, sure?: (on: boolean) => Parameters<typeof ask>[0] | undefined, { back = false, off = false } = {}) => { const checked = back ? !p[name] : !!p[name]; return <Line title={title} control={<Switch label={title} checked={checked} disabled={save.isPending || (off && !checked)} onChange={async (on) => { const q = sure?.(on); if (!q || (await ask(q))) save.mutate({ [name]: back ? !on : on }); }} />}>{about}</Line>; };
  const suffixes = ((p.dns_search_suffixes ?? []) as Row[]).map((s) => s.suffix as string);
  return (
    <>
      <Card title="How the client works">
        <Line title={modeLabel(mode)} control={change('mode', 'how the client works')}>{MODES.find(([m]) => m === mode)?.[2]}{mode === 'proxy' && ` It listens on port ${p.service_mode_v2?.port ?? 40000}.`} {mode !== 'posture_only' && mode !== '1dot1' && `Traffic goes to Cloudflare with ${PROTOCOLS.find(([x]) => x === p.tunnel_protocol)?.[1] ?? 'the protocol that Cloudflare chooses'}.`}</Line>
      </Card>
      <Card title="What people may do">
        {flip('switch_locked', 'Turn the client off', p.switch_locked ? 'No. The client always runs, and people need a code from you to turn it off for a while.' : 'Yes, whenever they want. Then no policy counts on the device.', (on) => (on ? undefined : { title: 'Keep people from turning the client off?', body: 'Where the client cannot connect, for example behind some hotel networks, people have no internet until you give them a code. Allow codes under Devices, Settings.', action: 'Lock it' }), { back: true })}
        <Line title="Turns on again by itself" control={change('auto', 'when the client turns on again')}>{p.auto_connect ? `${span(p.auto_connect)} after somebody has turned it off.` : 'No. If somebody turns it off, it stays off.'}</Line>
        {flip('allow_mode_switch', 'Switch between all traffic and only DNS', 'With only DNS, web and network policies do not count.')}
        {flip('allowed_to_leave', 'Leave your organization', p.allowed_to_leave === false ? 'No. People cannot sign out of your organization in the client.' : 'Yes. After that, no policy counts on the device. Devices that you set up with a management tool can never leave.')}
        {flip('allow_updates', 'Hear about new versions', 'The client says that there is a new version. People need the rights to install it.')}
        {flip('uninstall_protection', 'Remove the client only with a code', 'For Windows. Without a code from the page of the device, nobody can remove or replace the client.', (on) => (on ? { title: 'Protect the client?', body: 'Nobody can remove, update or replace the client on Windows without a code from you, also not an administrator of the device.', action: 'Protect it', safe: true } : undefined))}
        <Line title="Ask for help in the client" control={change('support', 'button for help')}>{p.support_url ? <>The button leads to <span className="mono">{p.support_url}</span>.</> : 'The client shows no button for it.'}</Line>
      </Card>
      <Card title="On the way">
        <Line title="Hotels, trains and cafés" control={change('captive', 'networks with a sign-in page')}>{p.captive_portal ? `If a network shows a sign-in page first, the client steps aside for ${span(p.captive_portal)}.` : 'The client does not step aside for networks with a sign-in page. People cannot get into some of them.'}</Line>
        <Line title="Home network" control={excludes ? change('lan', 'access to the home network') : undefined}>{!excludes ? 'Only possible if everything goes through Cloudflare, see Split tunnels.' : p.lan_allow_minutes === undefined || p.lan_allow_minutes === null ? 'People cannot ask the client for access to printers and other devices at home.' : `People can open the way to devices at home, ${p.lan_allow_minutes ? `for ${span(p.lan_allow_minutes * 60)} each time` : 'until the client connects again'}.`}</Line>
        {flip('exclude_office_ips', 'Microsoft 365 goes past Cloudflare', excludes ? 'Faster for calls and large files. No policy, virus scan or log counts for Microsoft 365 then.' : 'Only possible if everything goes through Cloudflare, see Split tunnels.', (on) => (on ? { title: 'Let Microsoft 365 go past Cloudflare?', body: 'Outlook, Teams, SharePoint and OneDrive are then neither filtered nor written down.', action: 'Turn on' } : undefined), { off: !excludes })}
      </Card>
      <Card title="Names inside your network">
        <Line title="Endings for short names" control={change('suffixes', 'endings for short names')}>{suffixes.length ? `Who enters “wiki” gets to ${suffixes.map((s) => `wiki.${s}`).slice(0, 3).join(', then ')}.` : 'None. People have to write names in full, such as wiki.corp.example.com.'}</Line>
        {flip('register_interface_ip_with_dns', 'Tell your DNS server where the device is', 'With Active Directory, other devices then find this one by its name, also from outside.')}
        {flip('disable_auto_fallback', 'Ask only your DNS servers for local domains', 'If a local domain has no DNS server of its own, the client does not try the one of the network either.')}
      </Card>
      {(p.virtual_networks || p.global_acceleration) && <p className="small muted">This profile also has settings for {[p.virtual_networks && 'virtual networks', p.global_acceleration && 'China'].filter(Boolean).join(' and ')}. They stay as they are, and can be changed in Cloudflare.</p>}
      {open === 'mode' && <ModeDialog {...form} />}
      {open === 'auto' && <SecondsDialog {...form} name="auto_connect" title="Turn on again by itself" label="After" none="Never" values={[60, 180, 300, 600, 900, 1800, 3600, 14_400, 86_400]} hint="Keep this short if you lock the client: just long enough to sign in to a hotel network." />}
      {open === 'captive' && <SecondsDialog {...form} name="captive_portal" title="Networks with a sign-in page" label="Step aside for" none="Do not step aside" values={[60, 180, 300, 600, 900]} hint="The client does not filter during this time." />}
      {open === 'support' && <SupportDialog {...form} />}
      {open === 'lan' && <LanDialog {...form} />}
      {open === 'suffixes' && <SuffixDialog {...form} />}
    </>
  );
}

interface FormProps { id: string; profile: Profile; onClose: () => void }
function useForm({ id, profile, onClose }: FormProps) {
  const account = useAccount(), [p] = useState(profile), save = useSaveProfile(id, p, '', { inline: true }), { key } = useResource(PROFILES);
  return { p, send: (change: Row) => save.mutateAsync(change), base: { action: 'Save', success: 'Changes saved', refresh: [profileKey(account.id, id), key], needs: NEEDS, onClose } };
}
const optionsWith = (options: [string, string][], value: string, label: string) => (options.some(([id]) => id === value) ? options : [...options, [value, label] as [string, string]]).map(([id, text]) => <option key={id} value={id}>{text}</option>);

function ModeDialog(props: FormProps) {
  const { p, send, base } = useForm(props), start = modeOf(p), [mode, setMode] = useState(start), [port, setPort] = useState(String(p.service_mode_v2?.port ?? 40_000)), [first] = useState(p.tunnel_protocol ?? ''), [protocol, setProtocol] = useState(first), same = mode === start && protocol === first && (mode !== 'proxy' || Number(port) === (p.service_mode_v2?.port ?? 40_000));
  return (
    <ChangeDialog {...base} title="How the client works" same={() => same} send={() => send({ ...(mode === start && (mode !== 'proxy' || Number(port) === p.service_mode_v2?.port) ? {} : { service_mode_v2: { mode, ...(mode === 'proxy' ? { port: Number(port) } : {}) } }), ...(protocol === first ? {} : { tunnel_protocol: protocol }) })}
      problem={() => (mode !== 'proxy' ? null : !(Number.isInteger(Number(port)) && Number(port) > 0 && Number(port) < 65_536) ? 'The port has to be between 1 and 65535.' : protocol === 'wireguard' ? 'This way needs MASQUE.' : null)}
      sure={() => ask({ title: 'Change how the client works?', action: 'Save', body: <div className="stack tight"><p>{MODES.find(([m]) => m === mode)?.[2]}</p><p>{mode !== start && ['1dot1', 'posture_only', 'proxy'].includes(mode) ? 'People can no longer reach private networks behind your tunnels as before. ' : ''}Every device with this profile loses its connection for a moment{protocol === 'wireguard' && first !== 'wireguard' ? ', and some networks do not let WireGuard through, so people there have no internet' : ''}. {SOON}</p></div> })}>
      <Field label="What goes through Cloudflare" hint={MODES.find(([m]) => m === mode)?.[2]}><select value={mode} onChange={(e) => setMode(e.target.value)}>{optionsWith(MODES.map(([m, label]) => [m, label]), start, start)}</select></Field>
      {mode === 'proxy' && <Field label="Port on the device" hint="Programs use 127.0.0.1 with this port as their proxy."><input inputMode="numeric" value={port} onChange={(e) => setPort(e.target.value)} /></Field>}
      <Field label="Protocol" hint="MASQUE looks like a usual website, so more networks let it through."><select value={protocol} onChange={(e) => setProtocol(e.target.value)}>{optionsWith([['', 'As Cloudflare chooses'], ...PROTOCOLS], first, first)}</select></Field>
    </ChangeDialog>
  );
}
function SecondsDialog({ name, title, label, none, values, hint, ...props }: FormProps & { name: 'auto_connect' | 'captive_portal'; title: string; label: string; none: string; values: number[]; hint: string }) {
  const { p, send, base } = useForm(props), start = String(p[name] ?? 0), [value, setValue] = useState(start);
  return <ChangeDialog {...base} title={title} same={() => value === start} send={() => send({ [name]: Number(value) })}><Field label={label} hint={hint}><select value={value} onChange={(e) => setValue(e.target.value)}>{optionsWith([['0', none], ...values.map((v): [string, string] => [String(v), span(v)])], start, span(Number(start)))}</select></Field></ChangeDialog>;
}
function SupportDialog(props: FormProps) {
  const { p, send, base } = useForm(props), start = p.support_url ?? '', [value, setValue] = useState<string>(start);
  return <ChangeDialog {...base} title="Button for help in the client" same={() => value.trim() === start} send={() => send({ support_url: value.trim() })} problem={() => (!value.trim() || /^(https:\/\/[^\s]+\.[^\s]+|mailto:[^\s@]+@[^\s@]+)$/i.test(value.trim()) ? null : 'Enter an address that begins with https:// or mailto:.')}><Field label="It leads to (optional)" hint="A page, or an email address as mailto:support@example.com. Empty hides the button."><input value={value} placeholder="https://support.example.com" spellCheck={false} onChange={(e) => setValue(e.target.value)} /></Field></ChangeDialog>;
}
function LanDialog(props: FormProps) {
  const { p, send, base } = useForm(props), start = p.lan_allow_minutes === undefined || p.lan_allow_minutes === null ? '' : String(p.lan_allow_minutes), [value, setValue] = useState(start), size = p.lan_allow_subnet_size ?? 24;
  return (
    <ChangeDialog {...base} title="Access to the home network" same={() => value === start} send={() => send(value === '' ? { lan_allow_minutes: null } : { lan_allow_minutes: Number(value), lan_allow_subnet_size: size })}
      sure={() => (start === '' ? ask({ title: 'Let people open the way to their home network?', body: 'While it is open, addresses that your company uses as well lead to devices at home. Somebody in the same network could pretend to be a server of yours.', action: 'Allow it' }) : Promise.resolve(true))}>
      <Field label="Each time for" hint={`For printers and storage at home. The client opens up to ${num(2 ** (32 - Number(size)))} addresses.`}><select value={value} onChange={(e) => setValue(e.target.value)}>{optionsWith([['', 'Not allowed'], ['15', '15 minutes'], ['30', '30 minutes'], ['60', '1 hour'], ['240', '4 hours'], ['0', 'Until the client connects again']], start, `${start} minutes`)}</select></Field>
    </ChangeDialog>
  );
}
function SuffixDialog(props: FormProps) {
  const { p, send, base } = useForm(props), was = (p.dns_search_suffixes ?? []) as { suffix: string; description?: string }[], start = was.map((s) => s.suffix).join('\n'), [text, setText] = useState(start), rows = [...new Set(text.split(/[\s,;]+/).map((s) => s.trim().toLowerCase()).filter(Boolean))];
  return (
    <ChangeDialog {...base} title="Endings for short names" same={() => rows.join('\n') === start} send={() => send({ dns_search_suffixes: rows.map((suffix) => was.find((s) => s.suffix === suffix) ?? { suffix }) })} problem={() => { const odd = rows.map((r) => domainProblem(r, [], [])).find(Boolean); return odd ?? null; }}>
      <Field label="Endings (optional)" hint="One per line. The client tries them from top to bottom."><textarea rows={3} value={text} placeholder="corp.example.com" spellCheck={false} onChange={(e) => setText(e.target.value)} /></Field>
    </ChangeDialog>
  );
}

/* ---------- Lists that are saved as a whole ---------- */

/** What is not saved yet, with what it means. */
function SaveBar({ added, removed, effects: list, error, attempt, busy, onDiscard, onSave }: { added: number; removed: number; effects: Effect[]; error: Error | null; attempt: number; busy: boolean; onDiscard: () => void; onSave: () => void }) {
  if (!added && !removed) return <div className="ac-save"><span className="grow"><FormError error={error} attempt={attempt} /></span><Button onClick={onDiscard}>Close</Button></div>;
  return (
    <div className="ac-save" role="status">
      <span className="grow"><b>Not saved yet: {[added && `${num(added)} new or changed`, removed && `${num(removed)} taken out`].filter(Boolean).join(', ')}.</b> {list[0]?.text}<FormError error={error} attempt={attempt} /></span>
      <span className="row"><Button disabled={busy} onClick={onDiscard}>Discard</Button><Button kind="primary" busy={busy} onClick={onSave}>Save list</Button></span>
    </div>
  );
}
const RESTART = `Every device with this profile loses its connection for a moment. ${SOON}`;

interface Lists { exclude: Entry[]; include: Entry[] }
const tunnelKey = (account: string, id: string) => ['device-profile', account, id, 'split-tunnels'];
const loadLists = async (path: string): Promise<Lists> => { const [exclude, include] = await Promise.all(['exclude', 'include'].map((way) => get<Entry[] | null>(`${path}/${way}`))); return { exclude: exclude ?? [], include: include ?? [] }; };
const STALE = 'Somebody else changed this list meanwhile, so nothing was saved.', AGAIN = 'It is loaded again. Your changes are gone, so make them once more.';

function SplitTunnels({ id }: { id: string; profile: Profile }) {
  const account = useAccount(), path = pathOf(account.id, id), key = tunnelKey(account.id, id), query = useApi(key, () => loadLists(path));
  return <Async query={query} needs={NEEDS} rows={8} bare>{(lists) => <Tunnels id={id} lists={lists} reload={query.refetch} />}</Async>;
}

function Tunnels({ id, lists, reload }: { id: string; lists: Lists; reload: () => Promise<unknown> }) {
  const account = useAccount(), path = pathOf(account.id, id), way = wayOf(lists.exclude, lists.include), [draft, setOwn] = useState<{ list: Entry[]; seen: Entry[] } | null>(null), saved = draft?.seen ?? lists[way], list = draft?.list ?? saved, diff = changes(entriesBody(saved), entriesBody(list)), dirty = !!draft && (diff.added.length > 0 || diff.removed.length > 0);
  const [text, setText] = useState(''), [open, setOpen] = useState<{ old?: Entry; list: Entry[]; seen: Entry[] } | null>(null), [switching, setSwitching] = useState(false), latest = useRef(dirty);
  latest.current = dirty;
  useLeaveGuard(() => latest.current, { title: 'Leave without saving the list?', body: 'Your changes are lost.', action: 'Leave' });
  /** The changes belong to the list as it was when they began. It may be loaded again meanwhile. */
  const setDraft = (next: Entry[] | null) => setOwn(next && { list: next, seen: saved }), start = (old?: Entry) => setOpen({ old, list, seen: saved });
  const refresh = [tunnelKey(account.id, id), profileKey(account.id, id)], routes = useRoutes(), missing = unreached(way, list, routes.list), missed = missing.filter((m) => m.whole), parts = missing.filter((m) => !m.whole), means = effects(way, saved, list);
  /** PUT replaces the whole list, so it is read again right before, and looked at afterwards. */
  const put = async (from: Way, seen: Entry[], to: Way, next: Entry[]) => {
    const now = await loadLists(path);
    if (!sameList(now[from], seen)) throw new Stale();
    await call({ method: 'PUT', path: `${path}/${to}`, body: entriesBody(next) });
    const after = await loadLists(path);
    if (!sameList(after[to].map(placeOf).map((address) => ({ address })), next.map(placeOf).map((address) => ({ address })))) throw new Error('Cloudflare saved another list than expected. Look at it now, so that nobody loses the connection.');
  };
  const save = useAction(async () => { try { await put(way, saved, way, list); } catch (error) { if (!(error instanceof Stale)) throw error; setDraft(null); await reload(); throw new Error(`${STALE} ${AGAIN}`); } }, { success: 'List saved', refresh, needs: NEEDS, inline: true, onDone: () => setDraft(null) });
  const reset = useAction(async () => { await call({ method: 'DELETE', path: `${path}/exclude` }); }, { success: 'The list is as Cloudflare begins with it', refresh, needs: NEEDS, onDone: () => setDraft(null) });
  const submit = async () => { const bad = means.some((e) => e.level === 'bad'); if (await ask({ title: 'Save this list?', body: <div className="stack tight">{means.map((e) => <p key={e.text}>{e.text}</p>)}<p>{RESTART}</p></div>, action: 'Save list', safe: !bad, typeToConfirm: bad ? 'save' : undefined })) save.mutate(); };
  const words = text.trim().toLowerCase(), shown = words ? list.filter((e) => `${placeOf(e)} ${e.description ?? ''}`.toLowerCase().includes(words)) : list, isNew = (e: Entry) => !!draft && !saved.includes(e);
  const exclude = way === 'exclude';
  return (
    <div className="stack">
      <Card title="Which traffic goes through Cloudflare">
        <Line title={exclude ? 'Everything, except the list below' : 'Only the list below'} control={<Button disabled={dirty} title={dirty ? 'Save or discard your changes first' : undefined} onClick={() => setSwitching(true)}>Switch</Button>}>{exclude ? 'Policies count for all traffic that is not in the list. This is how Cloudflare begins.' : 'All other traffic goes straight to the internet, and no web or network policy counts for it.'} DNS lookups go through Cloudflare either way, except for the local domains.</Line>
        {missed.length > 0 && <div className="zg-pad" style={{ paddingTop: 14 }}><div className="trust-warn"><TriangleAlert size={16} /><div><b>{missed.length === 1 ? 'A private network cannot be reached' : `${missed.length} private networks cannot be reached`}</b> with this profile, although a tunnel leads there: {missed.slice(0, 3).map((m) => `${m.route}${m.outside.length ? ` (kept out by ${names(m.outside)})` : ''}`).join(', ')}{missed.length > 3 && ` and ${missed.length - 3} more`}. <button type="button" className="link" disabled={save.isPending} onClick={() => setDraft(missed.reduce((l, m) => openWay(way, l, m.route), list))}>Make a way</button></div></div></div>}
        {parts.length > 0 && <p className="zg-pad small muted">{parts.slice(0, 3).map((m) => `Of the private network ${m.route}, a part goes past Cloudflare: ${names(m.outside)}.`).join(' ')}{parts.length > 3 && ` The same is true for ${parts.length - 3} more.`}</p>}
        {(routes.failed || routes.more) && <p className="zg-pad small muted">{routes.failed ? 'Your private networks could not be read, so it is not known whether devices with this profile reach them.' : 'You have more private networks than were loaded, so not all of them were checked.'}</p>}
      </Card>
      <Card title={<><h2>{exclude ? 'Goes past Cloudflare' : 'Goes through Cloudflare'}</h2>{list.length > 0 && <span className="count">{num(list.length)}</span>}</>} actions={<>{list.length > 8 && <SearchBox value={text} onChange={setText} placeholder="Filter entries" />}{exclude && !sameList(saved, DEFAULT_ENTRIES) && <Button busy={reset.isPending} onClick={async () => { const back = effects('exclude', saved, DEFAULT_ENTRIES); if (await ask({ title: 'Back to the list that Cloudflare begins with?', body: <div className="stack tight"><p>All of your own entries are lost.</p>{back.map((e) => <p key={e.text}>{e.text}</p>)}<p>{RESTART}</p></div>, action: 'Start over', typeToConfirm: 'start over' })) reset.mutate(); }}><RotateCcw size={14} /> Start over</Button>}<Button kind="primary" disabled={save.isPending} onClick={() => start()}><Plus size={15} /> Add entry</Button></>}>
        {!list.length ? <Empty title={exclude ? 'Nothing goes past Cloudflare' : 'Nothing goes through Cloudflare'}>{exclude ? 'Devices need a few addresses to get into a network at all. Start over to get them back.' : 'Add the private networks and domains that people reach through Cloudflare.'}</Empty> : !shown.length ? <Empty title={`Nothing matches “${text}”`} action={<Button onClick={() => setText('')}>Clear filter</Button>} /> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Address or domain</th><th>Description</th><th /></tr></thead>
            <tbody>{shown.map((e) => <tr key={placeOf(e)} className={isNew(e) ? 'zg-changed' : undefined}><td className="mono"><div className="cell">{placeOf(e)}</div></td><td><div className="cell">{e.description}</div></td><td><div className="row" style={{ justifyContent: 'flex-end' }}><IconButton label={`Edit ${placeOf(e)}`} disabled={save.isPending} onClick={() => start(e)}><Pencil size={15} /></IconButton><IconButton danger label={`Take out ${placeOf(e)}`} disabled={save.isPending} onClick={() => setDraft(list.filter((x) => x !== e))}><Trash2 size={15} /></IconButton></div></td></tr>)}</tbody>
          </table></div>
        )}
      </Card>
      {(dirty || save.error) && <SaveBar added={diff.added.length} removed={diff.removed.filter((r) => !diff.added.some((a) => placeOf(a) === placeOf(r))).length} effects={means} error={save.error} attempt={save.submittedAt} busy={save.isPending} onDiscard={() => { setDraft(null); save.reset(); }} onSave={submit} />}
      {open && <EntryDialog old={open.old} list={open.list} way={way} onClose={() => setOpen(null)} onSave={(e) => { setOwn({ list: open.old ? open.list.map((x) => (x === open.old ? e : x)) : [...open.list, e], seen: open.seen }); setOpen(null); }} />}
      {switching && <SwitchDialog way={way} saved={saved} routes={routes} refresh={refresh} send={put} onClose={() => setSwitching(false)} />}
    </div>
  );
}

const ROUTES = SECTIONS.networks.find((d) => d.id === 'routes')!;
interface Routes { list: string[]; loading: boolean; failed: boolean; /** Cloudflare has more. */ more: boolean }
/** Private networks behind the tunnels of the account. The token may read devices and no tunnels, and then none is known. */
function useRoutes(): Routes {
  const { data, error } = useResource(ROUTES).query;
  return { list: (data?.rows ?? []).map((r) => String(r.network)), loading: !data && !error, failed: !data && !!error, more: !!data?.more };
}
/** The list is not the one that the person has seen. */
class Stale extends Error { constructor() { super(`${STALE} Close this window and open it again.`); } }

function EntryDialog({ old, list, way, onSave, onClose }: { old?: Entry; list: Entry[]; way: Way; onSave: (e: Entry) => void; onClose: () => void }) {
  const [text, setText] = useState(old ? placeOf(old) : ''), [note, setNote] = useState(old?.description ?? '');
  return (
    <ChangeDialog title={old ? `Edit ${placeOf(old)}` : 'Add entry'} action={old ? 'Change entry' : 'Add entry'} success="" refresh={[]} needs={NEEDS} onClose={onClose} problem={() => entryProblem(text, list, old) ?? (note.length > 100 ? 'The description can have up to 100 characters.' : null)} send={async () => onSave(entryOf(text, note))}>
      <Field label="IP range or domain" hint={`Such as 10.0.0.0/8, files.example.com or *.example.com. ${way === 'exclude' ? 'This traffic goes past Cloudflare.' : 'This traffic goes through Cloudflare.'} An IP range works better than a domain.`}><input value={text} spellCheck={false} autoComplete="off" onChange={(e) => setText(e.target.value)} /></Field>
      <Field label="Description (optional)" hint="People see it in the client."><input value={note ?? ''} onChange={(e) => setNote(e.target.value)} /></Field>
    </ChangeDialog>
  );
}

function SwitchDialog({ way: now, saved: list, routes, refresh, send, onClose }: { way: Way; saved: Entry[]; routes: Routes; refresh: unknown[][]; send: (from: Way, seen: Entry[], to: Way, next: Entry[]) => Promise<void>; onClose: () => void }) {
  const { way, saved } = useOpened({ way: now, saved: list });
  const known = routes.loading ? 'Your private networks are still loading.' : routes.failed ? 'Your private networks could not be read, so enter them yourself.' : routes.more ? 'Only a part of your private networks is filled in, so add the others yourself.' : routes.list.length ? 'Your private networks are filled in.' : 'No tunnel leads to a private network.';
  const team = useOrganization().data?.auth_domain, toInclude = way === 'exclude', [own, setText] = useState<string | null>(null), text = own ?? [...new Set([...routes.list, ...(team ? [team] : [])])].join('\n'), rows = [...new Set(text.split(/[\s,;]+/).filter(Boolean))], next = toInclude ? rows.map((r) => entryOf(r, '')) : DEFAULT_ENTRIES;
  return (
    <ChangeDialog title={toInclude ? 'Send only a list through Cloudflare' : 'Send everything through Cloudflare'} action="Switch" success="Switched" refresh={refresh} needs={NEEDS} onClose={onClose} send={() => send(way, saved, toInclude ? 'include' : 'exclude', next)}
      problem={() => (!toInclude ? null : routes.loading ? `${known} Try it again in a moment.` : !rows.length ? 'Enter at least one address or domain. Otherwise nothing goes through Cloudflare.' : rows.map((r) => entryProblem(r, [])).find(Boolean) ?? null)}
      sure={() => ask({ title: toInclude ? 'Send only this list through Cloudflare?' : 'Send everything through Cloudflare?', typeToConfirm: 'switch', action: 'Switch', body: <div className="stack tight"><p>{toInclude ? `Everything else goes straight to the internet. No web or network policy counts for it any more, and nobody sees it in the log.` : 'All traffic of the devices goes through Cloudflare then, and your policies count for it. Private addresses stay outside, as Cloudflare begins with it.'}</p><p>The {num(saved.length)} entries that are there now are lost.</p><p>{RESTART}</p></div> })}>
      {toInclude ? <Field label="Goes through Cloudflare" hint={`One IP range or domain per line. ${known} ${team ? 'Your team domain is filled in too.' : 'Add your team domain, such as example.cloudflareaccess.com.'} Also add the address of your login method, or people cannot sign in when a policy needs the client.`}><textarea rows={6} value={text} spellCheck={false} onChange={(e) => setText(e.target.value)} /></Field> : <p className="muted">The list then begins with the entries of Cloudflare, which keep private addresses and the basics of a network outside.</p>}
      <p className="small muted">The present list is deleted. To keep it, copy it: <span className="mono break" style={{ userSelect: 'text' }}>{saved.map(placeOf).join(', ') || 'nothing'}</span></p>
    </ChangeDialog>
  );
}

/* ---------- Local domains ---------- */

const domainKey = (account: string, id: string) => ['device-profile', account, id, 'local-domains'];
function LocalDomains({ id }: { id: string; profile: Profile }) {
  const account = useAccount(), path = `${pathOf(account.id, id)}/fallback_domains`, query = useApi(domainKey(account.id, id), async () => (await get<Fallback[] | null>(path)) ?? []);
  return <Async query={query} needs={NEEDS} rows={8} bare>{(list) => <Domains id={id} now={list} reload={query.refetch} />}</Async>;
}

function Domains({ id, now, reload }: { id: string; now: Fallback[]; reload: () => Promise<unknown> }) {
  const account = useAccount(), path = `${pathOf(account.id, id)}/fallback_domains`, [draft, setOwn] = useState<{ list: Fallback[]; seen: Fallback[] } | null>(null), saved = draft?.seen ?? now, list = draft?.list ?? saved, diff = changes(fallbackBody(saved), fallbackBody(list)), dirty = !!draft && (diff.added.length > 0 || diff.removed.length > 0), [open, setOpen] = useState<{ old?: Fallback; list: Fallback[]; seen: Fallback[] } | null>(null), latest = useRef(dirty);
  latest.current = dirty;
  useLeaveGuard(() => latest.current, { title: 'Leave without saving the list?', body: 'Your changes are lost.', action: 'Leave' });
  const setDraft = (next: Fallback[] | null) => setOwn(next && { list: next, seen: saved }), start = (old?: Fallback) => setOpen({ old, list, seen: saved });
  const refresh = [domainKey(account.id, id), profileKey(account.id, id)], means = domainEffects(saved, list);
  const save = useAction(async () => {
    const fresh = (await get<Fallback[] | null>(path)) ?? [];
    if (!sameList(fallbackBody(fresh), fallbackBody(saved))) { setDraft(null); await reload(); throw new Error(`${STALE} ${AGAIN}`); }
    await call({ method: 'PUT', path, body: fallbackBody(list) });
  }, { success: 'List saved', refresh, needs: NEEDS, inline: true, onDone: () => setDraft(null) });
  const reset = useAction(() => call({ method: 'DELETE', path }), { success: 'The list is as Cloudflare begins with it', refresh, needs: NEEDS, onDone: () => setDraft(null) });
  const submit = async () => { const bad = means.some((e) => e.level === 'bad'); if (await ask({ title: 'Save this list?', body: <div className="stack tight">{means.map((e) => <p key={e.text}>{e.text}</p>)}<p>{RESTART}</p></div>, action: 'Save list', safe: !bad, typeToConfirm: bad ? 'save' : undefined })) save.mutate(); };
  const own = [...list].sort((a, b) => Number(!!b.dns_server?.length) - Number(!!a.dns_server?.length));
  return (
    <div className="stack">
      <Card title={<><h2>Local domains</h2>{list.length > 0 && <span className="count">{num(list.length)}</span>}</>} actions={<><Button busy={reset.isPending} onClick={async () => { if (await ask({ title: 'Back to the list that Cloudflare begins with?', body: `All of your own domains and DNS servers are lost, so names inside your network no longer open. ${RESTART}`, action: 'Start over', typeToConfirm: 'start over' })) reset.mutate(); }}><RotateCcw size={14} /> Start over</Button><Button kind="primary" disabled={save.isPending} onClick={() => start()}><Plus size={15} /> Add domain</Button></>}>
        <p className="zg-pad muted">For these domains, the client asks a DNS server inside your network and not Gateway. So DNS policies and the log do not count for them. Each entry also counts for everything below it.</p>
        {!list.length ? <Empty title="No local domains">Gateway answers all names. Names that only your own DNS server knows do not open.</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Domain</th><th>DNS servers</th><th>Description</th><th /></tr></thead>
            <tbody>{own.map((f) => <tr key={f.suffix} className={draft && !saved.includes(f) ? 'zg-changed' : undefined}><td className="mono"><div className="cell">{f.suffix}</div></td><td className={f.dns_server?.length ? 'mono' : 'muted'}>{f.dns_server?.length ? f.dns_server.join(', ') : 'The one of the network'}</td><td><div className="cell">{f.description}</div></td><td><div className="row" style={{ justifyContent: 'flex-end' }}><IconButton label={`Edit ${f.suffix}`} disabled={save.isPending} onClick={() => start(f)}><Pencil size={15} /></IconButton><IconButton danger label={`Take out ${f.suffix}`} disabled={save.isPending} onClick={() => setDraft(list.filter((x) => x !== f))}><Trash2 size={15} /></IconButton></div></td></tr>)}</tbody>
          </table></div>
        )}
      </Card>
      {(dirty || save.error) && <SaveBar added={diff.added.length} removed={diff.removed.filter((r) => !diff.added.some((a) => a.suffix === r.suffix)).length} effects={means} error={save.error} attempt={save.submittedAt} busy={save.isPending} onDiscard={() => { setDraft(null); save.reset(); }} onSave={submit} />}
      {open && <DomainDialog old={open.old} list={open.list} onClose={() => setOpen(null)} onSave={(f) => { setOwn({ list: open.old ? open.list.map((x) => (x === open.old ? f : x)) : [...open.list, f], seen: open.seen }); setOpen(null); }} />}
    </div>
  );
}

function DomainDialog({ old, list, onSave, onClose }: { old?: Fallback; list: Fallback[]; onSave: (f: Fallback) => void; onClose: () => void }) {
  const [text, setText] = useState(old?.suffix ?? ''), [servers, setServers] = useState((old?.dns_server ?? []).join('\n')), [note, setNote] = useState(old?.description ?? ''), rows = [...new Set(servers.split(/[\s,;]+/).filter(Boolean))];
  return (
    <ChangeDialog title={old ? `Edit ${old.suffix}` : 'Add domain'} action={old ? 'Change domain' : 'Add domain'} success="" refresh={[]} needs={NEEDS} onClose={onClose} problem={() => domainProblem(text, rows, list, old) ?? ((note ?? '').length > 100 ? 'The description can have up to 100 characters.' : null)} send={async () => onSave(fallbackBody([{ suffix: text.trim().toLowerCase(), dns_server: rows, description: (note ?? '').trim() }])[0])}>
      <Field label="Domain" hint="Also counts for everything below it."><input value={text} placeholder="corp.example.com" spellCheck={false} autoComplete="off" onChange={(e) => setText(e.target.value)} /></Field>
      <Field label="DNS servers (optional)" hint="One IP address per line. Devices have to reach them, also through a tunnel. Without one, the server of the network that the device is in answers."><textarea rows={2} value={servers} placeholder="10.0.0.53" spellCheck={false} onChange={(e) => setServers(e.target.value)} /></Field>
      <Field label="Description (optional)"><input value={note ?? ''} onChange={(e) => setNote(e.target.value)} /></Field>
    </ChangeDialog>
  );
}
