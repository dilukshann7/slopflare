import { CircleCheck, CircleX, KeyRound, Tag, Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useAccount } from '../lib/account';
import { call, CfError, enc, get, getAll, useAction, useApi } from '../lib/api';
import { checkLabel, pairs, readTags, span, tagsText } from '../lib/device-profile';
import { ago, dash, dateTime, num } from '../lib/format';
import { leave } from '../lib/leave';
import type { Row } from '../lib/resource';
import { go } from '../lib/route';
import { systemName } from '../lib/zerotrust';
import { Figures, Tile } from '../ui/figures';
import { ask, Async, Badge, Button, Card, CopyButton, Dialog, Empty, Field, FormError, IconButton, Page, Segmented, Tabs } from '../ui/kit';
import { useResource } from '../ui/resource';
import { ChangeDialog } from './compute-forms';
import { CheckResults } from './device-results';
import type { ItemProps } from './registry';
import { DEVICES, Facts, Gone, NEEDS, useDeviceSettings, useGatewayNames } from './zt-gateway-parts';

interface Device extends Row { id: string; name?: string; device_type?: string; os_version?: string; client_version?: string; last_seen_at?: string; last_seen_user?: { id?: string; email?: string; name?: string } | null; tags?: Record<string, string> | null; last_seen_registration?: { policy?: { id: string; name: string; default?: boolean } | null } | null }
interface Registration extends Row { id: string; created_at?: string; last_seen_at?: string; revoked_at?: string | null; tunnel_type?: string | null; virtual_ipv4?: string | null; virtual_ipv6?: string | null; user?: { id?: string; email?: string; name?: string }; policy?: { id: string; name: string; default?: boolean } | null }
export interface Result extends Row { rule_id: string; rule_name: string; type: string; success: boolean; error?: string; check?: unknown; input?: unknown; timestamp?: string; user_email?: string }

/** What the list of devices adds up to. It is counted from the list itself. */
export function DeviceTotals() {
  const { query } = useResource(DEVICES);
  return (
    <Figures query={query} what="the number of devices">
      {({ rows, more }) => {
        if (!rows.length) return null;
        const day = 86_400_000, seen = (days: number) => rows.filter((r) => Date.now() - Date.parse(r.last_seen_at ?? '') < days * day).length, plus = more ? '+' : '', versions = new Map<string, number>();
        for (const r of rows) if (r.client_version) versions.set(`${r.device_type} ${String(r.client_version).split('.').slice(0, 2).join('.')}`, 1);
        return <div className="tiles"><Tile label="Devices" value={`${num(rows.length)}${plus}`} note="Signed in to your organization" /><Tile label="Seen today" value={`${num(seen(1))}${plus}`} note="In the last 24 hours" /><Tile label="Quiet for a month" value={num(rows.length - seen(30))} note="Perhaps they are no longer needed" /><Tile label="Versions of the client" value={num(versions.size)} note="Over all systems" /></div>;
      }}
    </Figures>
  );
}

/* ---------- One device ---------- */

type Tab = 'overview' | 'checks' | 'sign-ins';
const TABS: [Tab, string][] = [['overview', 'Overview'], ['checks', 'Checks'], ['sign-ins', 'Sign-ins']];
const profileLink = (p?: { id: string; name: string; default?: boolean } | null) => (p ? <button type="button" className="link" onClick={() => go('devices', 'profiles', p.default ? 'default' : p.id)}>{p.default ? 'Default profile' : p.name}</button> : dash);

export function DevicePage({ id, tab: at }: ItemProps) {
  const account = useAccount(), path = `/accounts/${account.id}/devices/physical-devices/${enc(id)}`, key = ['device', account.id, id], query = useApi(key, () => get<Device>(path, { include: 'last_seen_registration.policy' })), d = query.data, { key: list } = useResource(DEVICES), tab = TABS.find(([t]) => t === at)?.[0] ?? 'overview', back = { label: 'Devices', onClick: () => go('devices', 'devices') };
  const [codes, setCodes] = useState(false), [tagging, setTagging] = useState(false), registrations = useApi([...key, 'registrations'], async () => (await get<Registration[] | null>(`/accounts/${account.id}/devices/registrations`, { 'device.id': id, include: 'policy', per_page: 50 })) ?? []);
  const remove = useAction(() => call({ method: 'DELETE', path }), { success: 'Device removed', refresh: [list], needs: NEEDS, onDone: () => leave(['devices', 'devices', id], 'devices', 'devices') });
  if (query.error instanceof CfError && query.error.status === 404) return <Page title="Device" back={back}><Gone what="device" to={['devices', 'devices']} /></Page>;
  const system = d && `${d.device_type ? systemName(d.device_type) : 'Unknown system'}${d.os_version ? ` ${d.os_version}` : ''}`;
  return (
    <Page
      title={d?.name ?? '\u00a0'} back={back} part={TABS.find(([t]) => t === at)?.[1]} sub={d && [d.last_seen_user?.email, system].filter(Boolean).join(', ')}
      actions={d && <><Button onClick={() => setCodes(true)}><KeyRound size={14} /> Codes</Button><Button busy={remove.isPending} onClick={async () => { if (await ask({ title: `Remove ${d.name}?`, body: 'Everybody is signed out on this device. It no longer reaches private networks, and policies that need the client no longer let it in. It can join again if your rules allow it.', action: 'Remove device', typeToConfirm: (d.name ?? '').length <= 40 ? d.name : 'remove' })) remove.mutate(); }}><Trash2 size={14} /> Remove</Button></>}
    >
      <Tabs tabs={TABS} value={tab} onChange={(t) => go('devices', 'devices', id, t)} />
      <Async query={query} bare needs={NEEDS} rows={6}>
        {(device) => tab === 'overview' ? <Overview device={device} system={system!} registrations={registrations.data} onTags={() => setTagging(true)} /> : tab === 'checks' ? <Checks id={id} /> : <SignIns query={registrations} refresh={[key, list]} />}
      </Async>
      {codes && d && <CodesDialog device={d} query={registrations} onClose={() => setCodes(false)} />}
      {tagging && d && <TagsDialog device={d} path={path} refresh={[key, list]} onClose={() => setTagging(false)} />}
    </Page>
  );
}

const useChecks = (id: string) => { const account = useAccount(); return useApi(['device', account.id, id, 'checks'], async () => { const path = `/accounts/${account.id}/devices/physical-devices/${enc(id)}/posture/check`, both = await Promise.all(['client', 'integration'].map((posture_category) => getAll<Result>(path, { posture_category, platform: true }))); return both.flat(); }); };

function Overview({ device: d, system, registrations, onTags }: { device: Device; system: string; registrations?: Registration[]; onTags: () => void }) {
  const checks = useChecks(d.id).data, passed = checks?.filter((c) => c.success).length, profile = d.last_seen_registration?.policy, tags = Object.entries(d.tags ?? {}), ips = [...new Set((registrations ?? []).flatMap((r) => [r.virtual_ipv4, r.virtual_ipv6]).filter((x): x is string => !!x))];
  const text = (v: unknown): ReactNode => (v ? String(v) : undefined), full = (list: [string, ReactNode, true?][]) => list.filter(([, v]) => v !== undefined && v !== '');
  return (
    <div className="stack">
      <div className="tiles">
        <Tile label="Last seen" value={ago(d.last_seen_at)} note={dateTime(d.last_seen_at)} />
        <Tile label="Checks" value={checks ? (checks.length ? `${num(passed)} of ${num(checks.length)}` : dash) : dash} note={checks && (checks.length ? (passed === checks.length ? 'All passed' : <button type="button" className="link" onClick={() => go('devices', 'devices', d.id, 'checks')}>See what failed</button>) : 'No check is for this device')} />
        <Tile label="Sign-ins" value={num(d.active_registrations)} note="People with the client" />
        <Tile label="Client" value={d.client_version ? String(d.client_version).split('.').slice(0, 2).join('.') : dash} note={d.client_version} />
      </div>
      <div className="grid two">
        <Card title="The device" pad><Facts list={full([['System', system], ['Manufacturer', text(d.manufacturer)], ['Model', text(d.model)], ['Serial number', text(d.serial_number), true], ['MAC address', text(d.mac_address), true], ['More about the system', text(d.os_version_extra)], ['Several people', d.multiuser ? 'Yes, people share it' : undefined], ['Joined', dateTime(d.created_at)], ['ID', <span key="id">{d.id} <CopyButton text={d.id} label="Copy ID" /></span>, true]])} /></Card>
        <Card title="In your organization" pad><Facts list={full([['Used last by', d.last_seen_user?.id ? <button key="u" type="button" className="link" onClick={() => go('access', 'users', d.last_seen_user!.id!)}>{d.last_seen_user.email || d.last_seen_user.name}</button> : text(d.last_seen_user?.email)], ['Profile', profile ? profileLink(profile) : undefined], ['Addresses inside', ips.length ? <span key="ip" className="mono">{ips.join(', ')}</span> : undefined], ['Tags', <span key="tags" className="row wrap">{tags.length ? tags.map(([k, v]) => <span key={k} className="tag plain">{k}={v}</span>) : <span className="muted">None</span>} <Button aria-label="Change the tags" onClick={onTags}><Tag size={13} /> Change</Button></span>]])} /></Card>
      </div>
    </div>
  );
}

function TagsDialog({ device: given, path, refresh, onClose }: { device: Device; path: string; refresh: unknown[][]; onClose: () => void }) {
  const [d] = useState(given), start = tagsText(d.tags), [text, setText] = useState(start);
  return (
    <ChangeDialog title={`Tags of ${d.name}`} action="Save" success="Tags saved" refresh={refresh} needs={NEEDS} onClose={onClose} same={() => text.trim() === start.trim()} problem={() => readTags(text).problem ?? null}
      sure={() => (start ? ask({ title: 'Change the tags?', body: 'Policies and profiles that look at the tags can then count for this device, or no longer do.', action: 'Save', safe: true }) : Promise.resolve(true))}
      send={async () => {
        // All tags are replaced, so those that somebody else gave meanwhile would be lost.
        if (tagsText((await get<Device>(path)).tags) !== start) throw new Error('The tags were changed elsewhere after you opened this window. Close it and open it again.');
        await call({ method: 'PATCH', path, body: { tags: readTags(text).tags } });
      }}>
      <Field label="Tags" hint="One per line, as name=value. Gateway policies and device profiles can look at them."><textarea rows={4} value={text} placeholder="location=warehouse" spellCheck={false} onChange={(e) => setText(e.target.value)} /></Field>
    </ChangeDialog>
  );
}

/* ---------- Checks ---------- */

function Checks({ id }: { id: string }) {
  const query = useChecks(id), [open, setOpen] = useState<Result | null>(null), [view, setView] = useState<'now' | 'log'>('now');
  return (
    <div className="stack">
      <Segmented label="Results" value={view} onChange={setView} options={[['now', 'Now'], ['log', 'Earlier results']]} />
      {view === 'log' ? <CheckResults device={id} /> : (
        <Card title="Results of the checks">
          <Async query={query} needs={NEEDS}>
            {(list) => !list.length ? <Empty title="No check is for this device" action={<Button onClick={() => go('devices', 'posture')}>Open the checks</Button>}>A check looks at the state of a device, for example whether its disk is encrypted.</Empty> : (
              <div>{[...list].sort((a, b) => Number(a.success) - Number(b.success) || a.rule_name.localeCompare(b.rule_name)).map((c) => (
                <button key={`${c.rule_id} ${c.registration_id}`} type="button" className="zg-check" onClick={() => setOpen(c)}>{c.success ? <CircleCheck className="yes" size={18} /> : <CircleX className="no" size={18} />}<span><b>{c.rule_name}</b><p>{c.error || checkLabel(c.type)}</p></span><span className="small muted">{c.timestamp ? ago(c.timestamp) : 'Not looked at yet'}</span></button>
              ))}</div>
            )}
          </Async>
        </Card>
      )}
      {open && <ResultDialog result={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

/** What a check wants, next to what it found. */
export function ResultDialog({ result: r, facts = [], onClose }: { result: Result; facts?: [string, ReactNode][]; onClose: () => void }) {
  const input = (r.input ?? {}) as Row, lists = useGatewayNames(input.id ? ['lists'] : []).lists, want = pairs(input.id ? { ...input, id: lists?.find(([id]) => id === input.id)?.[1] ?? input.id } : r.input), found = pairs(r.check), used = [...((r.access ?? []) as string[]), ...((r.gateway ?? []) as string[])].length;
  return (
    <Dialog wide title={r.rule_name} onClose={onClose} footer={<><Button className="left" onClick={() => { onClose(); go('devices', 'posture'); }}>Open the checks</Button><Button kind="primary" onClick={onClose}>Close</Button></>}>
      <div className="ac-lead"><Badge status={r.success ? 'success' : 'failed'} label={r.success ? 'Passed' : 'Failed'} /> {r.error || (r.success ? 'The device is as it should be.' : 'The device is not as it should be.')}</div>
      <div className="zg-compare"><section className="inset"><h3>What it should be</h3>{want.length ? <Facts list={want} /> : <p className="muted">Nothing is written down.</p>}</section><section className="inset"><h3>What was found</h3>{found.length ? <Facts list={found} /> : <p className="muted">The device did not say anything.</p>}</section></div>
      <Facts list={[['Kind', checkLabel(r.type)], ...facts, ...(r.user_email ? [['Person', r.user_email] as [string, string]] : []), ['Time', r.timestamp ? dateTime(r.timestamp) : 'Not looked at yet'], ...(used ? [['Used by', `${used === 1 ? 'one policy' : `${num(used)} policies`}`] as [string, string]] : [])]} />
    </Dialog>
  );
}

/* ---------- Sign-ins ---------- */

function SignIns({ query, refresh }: { query: ReturnType<typeof useApi<Registration[]>>; refresh: unknown[][] }) {
  const account = useAccount(), remove = useAction((r: Registration) => call({ method: 'DELETE', path: `/accounts/${account.id}/devices/registrations/${enc(r.id)}` }), { success: 'Signed out', refresh, needs: NEEDS });
  return (
    <Card title="People on this device">
      <Async query={query} needs={NEEDS}>
        {(list) => !list.length ? <Empty title="Nobody is signed in">The client is not part of your organization on this device any more.</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Person</th><th>Address inside</th><th>Profile</th><th>Protocol</th><th>Last seen</th><th /></tr></thead>
            <tbody>{list.map((r) => <tr key={r.id}><td><div className="cell">{r.user?.email || r.user?.name || dash}</div><div className="small faint">Since {dateTime(r.created_at)}</div></td><td className="mono">{r.virtual_ipv4 || dash}</td><td>{profileLink(r.policy)}</td><td>{{ masque: 'MASQUE', wireguard: 'WireGuard' }[r.tunnel_type ?? ''] ?? dash}</td><td title={dateTime(r.last_seen_at)}>{r.revoked_at ? <Badge status="revoked" /> : ago(r.last_seen_at)}</td><td><IconButton danger label={`Sign out ${r.user?.email ?? r.id}`} disabled={remove.isPending} onClick={async () => { if (await ask({ title: `Sign out ${r.user?.email ?? 'this person'}?`, body: 'The device then no longer reaches private networks as this person, and policies that need the client no longer let it in. The person can sign in again.', action: 'Sign out' })) remove.mutate(r); }}><Trash2 size={15} /></IconButton></td></tr>)}</tbody>
          </table></div>
        )}
      </Async>
    </Card>
  );
}

/* ---------- Codes ---------- */

type Kind = 'off' | 'uninstall';
/** Codes that let somebody do what the profile forbids. They are shown on request, and not kept. */
function CodesDialog({ device, query, onClose }: { device: Device; query: ReturnType<typeof useApi<Registration[]>>; onClose: () => void }) {
  const registrations = query.data ?? [], account = useAccount(), base = `/accounts/${account.id}/devices`, settings = useDeviceSettings().data, allowed = !settings || !!settings.disable_for_time, [kind, setKind] = useState<Kind>('off'), [chosen, setWho] = useState(''), who = chosen || registrations[0]?.id, [hours, setHours] = useState('1'), [codes, setCodes] = useState<[string, string][]>([]), person = registrations.find((r) => r.id === who);
  const load = useAction(async () => {
    setCodes([]);
    if (kind === 'uninstall') { const { result } = await call<{ code?: string }>({ method: 'POST', path: `${base}/override_codes`, body: { type: 'uninstall_protection', scope: 'device', device_id: device.id, duration_hours: Number(hours) } }); if (!result?.code) throw new Error('Cloudflare did not answer with a code. Try it again.'); return setCodes([[`Valid for ${span(Number(hours) * 3600)}`, result.code]]); }
    const list = Object.entries((await get<{ disable_for_time?: Record<string, string> } | null>(`${base}/registrations/${enc(who!)}/override_codes`))?.disable_for_time ?? {}).sort(([a], [b]) => Number(a) - Number(b));
    // The codes on the page stay with this person, also when the list comes again in another order.
    setWho(who!);
    if (!list.length) throw new Error('Cloudflare has no code for this sign-in. Look whether codes are allowed under Devices, Settings.');
    setCodes(list.map(([h, code]) => [`Off for up to ${span(Number(h) * 3600)}`, code]));
  }, { needs: NEEDS, inline: true });
  const change = <T,>(set: (v: T) => void) => (v: T) => { set(v); setCodes([]); load.reset(); };
  return (
    <Dialog title={`Codes for ${device.name}`} onClose={onClose} footer={<><Button onClick={onClose}>Close</Button>{(kind === 'uninstall' || (allowed && registrations.length > 0)) && <Button kind="primary" busy={load.isPending} onClick={() => load.mutate()}>Show {codes.length ? 'new codes' : 'the code'}</Button>}</>}>
      <Segmented<Kind> label="What the code is for" value={kind} onChange={change(setKind)} options={[['off', 'Turn the client off'], ['uninstall', 'Remove the client']]} />
      <p className="muted">{kind === 'off' ? 'If the profile locks the client, somebody can turn it off for a while with this code. No policy counts on the device during that time. Give it only to people whom you know.' : 'If the profile protects the client on Windows, it can only be removed or replaced with this code.'}</p>
      {kind === 'off' ? (!allowed ? <div className="note-box"><div>Codes are not allowed now. <button type="button" className="link go" onClick={() => { onClose(); go('devices', 'settings'); }}>Allow them under Settings</button></div></div> : !query.data ? <Async query={query} rows={1} bare needs={NEEDS}>{() => null}</Async> : !registrations.length ? <p>Nobody is signed in to the client on this device, so there is no code.</p> : registrations.length > 1 && <Field label="Person"><select value={who} onChange={(e) => change(setWho)(e.target.value)}>{registrations.map((r) => <option key={r.id} value={r.id}>{r.user?.email ?? r.id}</option>)}</select></Field>) : <Field label="Valid for"><select value={hours} onChange={(e) => change(setHours)(e.target.value)}>{['1', '3', '8', '24'].map((h) => <option key={h} value={h}>{span(Number(h) * 3600)}</option>)}</select></Field>}
      {codes.map(([label, code]) => <div key={label} className="field"><span>{label}</span><div className="row inset"><span className="mono grow" style={{ userSelect: 'text', fontSize: 18, letterSpacing: 2 }}>{code}</span><CopyButton secret text={code} label={`Copy the code: ${label}`} /></div></div>)}
      {codes.length > 0 && kind === 'off' && <p className="small muted">{person?.user?.email ? `Only for ${person.user.email} on this device. ` : ''}In the client: Settings, then Enter admin code. Cloudflare makes new codes every hour.</p>}
      <FormError error={load.error} attempt={load.submittedAt} />
    </Dialog>
  );
}
