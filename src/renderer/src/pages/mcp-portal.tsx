import { ChevronRight, CircleAlert, CircleCheck, Pencil, Plus, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { SERVER_STATES } from '../data/mcp';
import { useAccount, useZones } from '../lib/account';
import { plural } from '../lib/ai-search';
import { call, CfError, getAll, useAction, useApi } from '../lib/api';
import { useOpened } from '../lib/careful';
import { ago, dateTime, num } from '../lib/format';
import { leave, useLeaveGuard } from '../lib/leave';
import { addressOf, basesOf, basesOfServer, capabilities, clientConfig, CODE_MODES, exposed, linksOf, newLink, portalBody, portalState, TARGET, troubleOf, withHidden, type Capability, type Link, type McpPortal, type McpServer } from '../lib/mcp';
import { go } from '../lib/route';
import { planRecord, zoneFor, type DnsEntry } from '../lib/tunnel';
import type { Zone } from '../lib/types';
import { ask, Async, Badge, Button, Card, CopyButton, Dialog, Empty, Field, FormError, IconButton, Page, SearchBox, Switch, Tabs } from '../ui/kit';
import { toast } from '../ui/toast';
import { ChangeDialog } from './compute-forms';
import { appOf, Calls, forgetApp, NEEDS, OPEN_AGAIN, useApps, useDays, usePortal, useServers, WhoMay } from './mcp-parts';
import { Capabilities, toolWords } from './mcp-tools';
import type { ItemProps } from './registry';

type Tab = 'overview' | 'servers' | 'people' | 'settings';
const TABS: [Tab, string][] = [['overview', 'Overview'], ['servers', 'Servers and tools'], ['people', 'Who may use it'], ['settings', 'Settings']];

/** Writes a change of a portal that was made while it looked like `seen`. Its servers are replaced as a whole, so it is read again right before, and looked at afterwards. */
function useSavePortal(id: string, success: string, { overtaken, ...options }: { /** What helps if somebody else was faster. */ overtaken: string; onDone?: () => void; inline?: boolean }) {
  const { path, load, refresh } = usePortal(id);
  return useAction(async ({ seen, change }: { seen: McpPortal; change: NonNullable<Parameters<typeof portalBody>[1]> }) => {
    const now = await load();
    if (portalState(now) !== portalState(seen)) throw new Error(`This portal was changed elsewhere after you opened it, so nothing was saved. ${overtaken}`);
    await call({ method: 'PUT', path, body: portalBody(now, change) });
    // It is saved by now, so a failed look at it is no reason to keep the draft.
    const after = change.links && await load().catch(() => null);
    if (after === null) toast.error('The portal is saved, but its tools could not be checked. Look at them once more.');
    else if (after && exposed(after, change.links!)) toast.error('Cloudflare saved the portal, but its tools are not all as you chose. Look at them now, so that nobody gets more than you want.');
    else if (success) toast.ok(success);
  }, { refresh, needs: NEEDS, ...options });
}

export function PortalPage({ id, tab: at }: ItemProps) {
  const { query } = usePortal(id), portal = query.data, tab = TABS.find(([t]) => t === at)?.[0] ?? 'overview', [days, picker] = useDays();
  const gone = query.error instanceof CfError && query.error.status === 404;
  return (
    <Page
      title={portal?.name ?? (gone ? 'Portal' : '\u00a0')} back={{ label: 'Portals', onClick: () => go('mcp', 'portals') }} part={tab === 'overview' ? undefined : TABS.find(([t]) => t === tab)![1]}
      sub={portal && <span className="row"><span className="mono truncate">{addressOf(portal)}</span><CopyButton text={addressOf(portal)} label="Copy address" /></span>} actions={portal && tab === 'overview' && picker}
    >
      {gone ? <Card><Empty title="This portal no longer exists" action={<Button onClick={() => go('mcp', 'portals')}>Show all portals</Button>}>It may have been deleted since the list was loaded.</Empty></Card> : (
        <>
          <Tabs value={tab} tabs={TABS} onChange={(t) => go('mcp', 'portals', id, t)} />
          <Async query={query} bare needs={NEEDS} rows={6}>
            {(p) => <div className="stack">{tab === 'overview' ? <Overview portal={p} days={days} /> : tab === 'servers' ? <Servers portal={p} /> : tab === 'people' ? <WhoMay kind="portal" item={p} /> : <Settings portal={p} />}</div>}
          </Async>
        </>
      )}
    </Page>
  );
}

/* ---------- Overview ---------- */

const findRecords = (zone: Zone, hostname: string) => getAll<DnsEntry>(`/zones/${zone.id}/dns_records`, { 'name.exact': hostname }, 100);

/** Leads the hostname of a portal to Cloudflare. A record that is there already is never replaced. */
export async function makeRecord(hostname: string, zones: Zone[]): Promise<void> {
  const zone = zoneFor(hostname, zones);
  if (!zone) throw new Error(`${hostname} is not on a domain of this account.`);
  const plan = planRecord(hostname, await findRecords(zone, hostname), TARGET), path = `/zones/${zone.id}/dns_records`;
  if (plan.kind === 'ask') throw new Error(`${hostname} has a DNS record that leads somewhere else. Change it in the DNS of ${zone.name}.`);
  if (plan.kind === 'proxy') await call({ method: 'PATCH', path: `${path}/${plan.id}`, body: { proxied: true } });
  if (plan.kind === 'create') await call({ method: 'POST', path, body: { type: 'CNAME', name: hostname, content: TARGET, proxied: true, ttl: 1 } });
}
const dnsKey = (account: string, hostname: string) => ['mcp-dns', account, hostname];
/** Whether the address of a portal leads to it. */
function useRecord(hostname: string) {
  const account = useAccount(), zones = useZones(), zone = zones.data && zoneFor(hostname, zones.data);
  const query = useApi(dnsKey(account.id, hostname), async () => planRecord(hostname, await findRecords(zone!, hostname), TARGET), { enabled: !!zone });
  return { zones: zones.data, zone, plan: query.data };
}

interface Step { text: string; about: string; action?: string; run?: () => void; busy?: boolean }

/** What keeps people from using the portal, with the way to change it. */
function Missing({ portal }: { portal: McpPortal }) {
  const account = useAccount(), { zones, zone, plan } = useRecord(portal.hostname), apps = useApps().rows, app = apps && appOf(apps, { kind: 'portal', item: portal }), servers = portal.servers ?? [], open = (tab: Tab) => go('mcp', 'portals', portal.id, tab);
  const record = useAction(() => makeRecord(portal.hostname, zones ?? []), { success: 'DNS record created', refresh: [dnsKey(account.id, portal.hostname)], needs: 'DNS' });
  const ill = servers.filter((s) => s.status && s.status !== 'ready');
  const steps: Step[] = [
    ...(plan?.kind === 'create' ? [{ text: 'The address leads nowhere yet', about: `It needs a DNS record on ${zone!.name}.`, action: 'Create DNS record', run: () => record.mutate(), busy: record.isPending }] : []),
    ...(plan?.kind === 'proxy' ? [{ text: 'The DNS record goes past Cloudflare', about: 'The portal answers only if the record is proxied.', action: 'Turn on the proxy', run: () => record.mutate(), busy: record.isPending }] : []),
    ...(plan?.kind === 'ask' ? [{ text: 'The address leads somewhere else', about: `${portal.hostname} has another DNS record. The portal needs a CNAME record to ${TARGET}.`, action: 'Open DNS', run: () => go('zones', zone!.id, 'dns') }] : []),
    ...(zones && !zone ? [{ text: 'The domain is not in this account', about: `Its DNS has to lead ${portal.hostname} to ${TARGET}.` }] : []),
    ...(apps && !app?.policies?.length ? [{ text: 'Nobody may use it yet', about: 'Access sends everybody away until a policy lets them in.', action: 'Choose who', run: () => open('people') }] : []),
    ...(!servers.length ? [{ text: 'It has no servers', about: 'People can connect, but they get no tools.', action: 'Add servers', run: () => open('servers') }] : []),
    ...ill.slice(0, 4).map((s) => ({ text: `${s.name}: ${(SERVER_STATES[s.status!] ?? s.status!).toLowerCase()}`, about: troubleOf(s)?.title ?? 'Its tools may be missing.', action: 'Look at it', run: () => go('mcp', 'servers', s.server_id ?? s.id) })),
  ];
  if (!steps.length) return apps && plan?.kind === 'keep' ? <div className="note-box md-good mcp-good"><CircleCheck size={16} /><div>Everything is set up. People can connect.</div></div> : null;
  return (
    <Card title={<><h2>What is missing</h2><span className="count">{steps.length}</span></>}>
      {steps.map((s) => <div key={s.text} className="setting"><div className="mcp-step"><CircleAlert size={16} /><div><h3>{s.text}</h3><p className="break">{s.about}</p></div></div>{s.action && <Button busy={s.busy} onClick={s.run}>{s.action}</Button>}</div>)}
    </Card>
  );
}

function Overview({ portal, days }: { portal: McpPortal; days: number }) {
  return (
    <>
      <Missing portal={portal} />
      <Calls scope={{ portal: portal.id }} days={days} />
      <Card title="Connect an AI program" pad>
        <div className="stack">
          <p className="muted">Add this address in your AI program as a remote MCP server. It opens a page on which people sign in.</p>
          <div className="inset row"><span className="mono break grow">{addressOf(portal)}</span><CopyButton text={addressOf(portal)} label="Copy address" /></div>
          <div className="stack tight"><p className="muted small">Programs that are set up with a file need this:</p><div className="ai-code"><header><span>JSON</span><CopyButton text={clientConfig(portal)} label="Copy code" /></header><pre>{clientConfig(portal)}</pre></div></div>
        </div>
      </Card>
    </>
  );
}

/* ---------- Servers and tools ---------- */

interface Entry { link: Link; server: McpServer | undefined; tools: Capability[]; prompts: Capability[] }
/** The tools of each server as they are with these settings. A server that is not in the portal yet comes from the list of servers. */
function entriesOf(portal: McpPortal, links: Link[], all: McpServer[]): Entry[] {
  return links.map((link) => {
    const here = portal.servers?.find((s) => (s.server_id ?? s.id) === link.server_id), server = (here as McpServer | undefined) ?? all.find((s) => s.id === link.server_id), hidden = !!link.default_disabled;
    const of = (kind: 'tools' | 'prompts') => capabilities(server?.[kind], link[`updated_${kind}`], here ? basesOf(here[`updated_${kind}`]) : basesOfServer(server?.[`updated_${kind}`]), hidden);
    return { link, server, tools: of('tools'), prompts: of('prompts') };
  });
}

function Servers({ portal: live }: { portal: McpPortal }) {
  // The portal is loaded again in the background, but a draft belongs to the portal that it was made from.
  const all = useServers(), [draft, setDraft] = useState<{ links: Link[]; seen: McpPortal } | null>(null), portal = draft?.seen ?? live, [open, setOpen] = useState<string | undefined>(portal.servers?.length === 1 ? portal.servers[0].server_id : undefined), [adding, setAdding] = useState(false);
  const first = linksOf(portal), links = draft?.links ?? first, list = entriesOf(portal, links, all.rows ?? []), before = entriesOf(portal, first, all.rows ?? []), dirty = !!draft, latest = useRef(dirty);
  latest.current = dirty;
  useLeaveGuard(() => latest.current, { title: `Leave ${portal.name} without saving?`, body: 'Its servers and tools stay as they were.', action: 'Leave' });
  const save = useSavePortal(portal.id, 'Portal saved', { overtaken: 'Discard your changes to see it as it is now.', inline: true, onDone: () => setDraft(null) });
  const forget = () => { setDraft(null); save.reset(); }, choose = (next: Link[]) => (JSON.stringify(next) === JSON.stringify(first) ? forget() : setDraft({ links: next, seen: portal }));
  const change = (link: Link) => choose(links.map((l) => (l.server_id === link.server_id ? link : l)));
  const lost = first.filter((l) => !links.some((x) => x.server_id === l.server_id)), nameOf = (id: string) => (portal.servers?.find((s) => s.server_id === id) ?? all.rows?.find((s) => s.id === id))?.name ?? id;
  const submit = async () => {
    if (!lost.length || (await ask({ title: lost.length === 1 ? `Take ${nameOf(lost[0].server_id)} out of ${portal.name}?` : `Take ${lost.length} servers out of ${portal.name}?`, body: <>People lose these tools the next time they connect{lost.length > 1 && <>: <b>{lost.map((l) => nameOf(l.server_id)).join(', ')}</b></>}. The {lost.length === 1 ? 'server itself stays' : 'servers themselves stay'}, but what you chose for the tools in this portal is lost.</>, action: 'Save portal' }))) save.mutate({ seen: portal, change: { links } });
  };
  return (
    <>
      <Card title={<><h2>Servers</h2>{list.length > 0 && <span className="count">{num(list.length)}</span>}</>} actions={<Button kind={list.length ? undefined : 'primary'} disabled={!all.rows} onClick={() => setAdding(true)}><Plus size={14} /> Add servers</Button>}>
        {!list.length ? <Empty title="No servers yet">Add servers to give people their tools.</Empty> : list.map(({ link, server, tools, prompts }, i) => {
          const id = link.server_id, name = server?.name ?? id, shown = open === id, was = before.find((b) => b.link.server_id === id);
          return (
            <section key={id} className="mcp-server">
              <header>
                <button type="button" aria-expanded={shown} onClick={() => setOpen(shown ? undefined : id)}><ChevronRight size={15} /><span className="grow"><b>{name}</b><small>{toolWords(tools, prompts)}{!was && ', new'}</small></span></button>
                {server?.status && server.status !== 'ready' && <Badge status={server.status === 'error' ? 'error' : 'pending'} label={SERVER_STATES[server.status]} />}
                <IconButton danger label={`Take ${name} out of this portal`} disabled={save.isPending} onClick={() => choose(links.filter((_, n) => n !== i))}><Trash2 size={15} /></IconButton>
              </header>
              {shown && (
                <div className="mcp-inside">
                  <Capabilities kind="tools" server={id} list={tools} before={was?.tools ?? tools} own={link.updated_tools} disabled={save.isPending} onChange={(updated_tools) => change({ ...link, updated_tools })} />
                  {prompts.length > 0 && <><h3 className="mcp-sub">Prompts</h3><Capabilities kind="prompts" server={id} list={prompts} before={was?.prompts ?? prompts} own={link.updated_prompts} disabled={save.isPending} onChange={(updated_prompts) => change({ ...link, updated_prompts })} /></>}
                  <div className="setting"><div className="grow"><h3>Offer new tools by themselves</h3><p>{link.default_disabled ? 'New tools of this server stay off until somebody turns them on here.' : 'New tools of this server are on as soon as Cloudflare finds them.'}</p></div><Switch label={`Offer new tools of ${name} by themselves`} checked={!link.default_disabled} disabled={save.isPending} onChange={(on) => change(withHidden(link, !on, tools, prompts))} /></div>
                  {server?.auth_type === 'oauth' && <div className="setting"><div className="grow"><h3>Everybody signs in with their own account</h3><p>{link.on_behalf === false ? 'Everybody uses the account of the person who added the server, and sees what that account sees.' : 'The server knows who asks, and each person sees only what is theirs.'}</p></div>
                    <Switch label={`Everybody signs in to ${name} with their own account`} checked={link.on_behalf !== false} disabled={save.isPending} onChange={async (on) => { if (on || (await ask({ title: `Share one account of ${name}?`, body: 'Everybody in this portal then acts with the account of the person who added the server. They can see and change whatever that account can.', action: 'Share the account' }))) change({ ...link, on_behalf: on }); }} /></div>}
                  <div className="mcp-foot"><button type="button" className="link go" onClick={() => go('mcp', 'servers', id)}>Open {name}</button></div>
                </div>
              )}
            </section>
          );
        })}
      </Card>
      {dirty && (
        <div className="ac-save" role="status">
          <span className="grow"><b>Nothing is saved yet.</b> People see the change the next time they connect.<FormError error={save.error} attempt={save.submittedAt} /></span>
          <span className="row"><Button disabled={save.isPending} onClick={forget}>Discard</Button><Button kind="primary" busy={save.isPending} onClick={submit}>Save portal</Button></span>
        </div>
      )}
      {adding && <AddServers rows={(all.rows ?? []).filter((s) => !links.some((l) => l.server_id === s.id))} onClose={() => setAdding(false)} onAdd={(chosen) => { choose([...links, ...chosen.map(newLink)]); setAdding(false); }} />}
    </>
  );
}

function AddServers({ rows, onAdd, onClose }: { rows: McpServer[]; onAdd: (servers: McpServer[]) => void; onClose: () => void }) {
  const [chosen, setChosen] = useState<string[]>([]), [text, setText] = useState(''), found = rows.filter((s) => `${s.name} ${s.id} ${s.hostname}`.toLowerCase().includes(text.trim().toLowerCase()));
  return (
    <Dialog title="Add servers" onClose={onClose} onSubmit={() => { if (chosen.length) onAdd(rows.filter((s) => chosen.includes(s.id))); }} footer={<><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" disabled={!chosen.length}>Add {chosen.length > 1 ? `${chosen.length} servers` : 'server'}</Button></>}>
      {!rows.length ? <Empty title="No other server" action={<Button onClick={() => go('mcp', 'servers')}>Show servers</Button>}>Every server that you have is in this portal. Add a new one to the list of servers first.</Empty> : (
        <>
          <p className="muted">All tools of a server are on at first, unless they are off at the server itself. You can change that before you save.</p>
          {rows.length > 8 && <SearchBox value={text} onChange={setText} placeholder="Search servers" />}
          <div className="ac-pick">{found.map((s) => <label key={s.id}><input type="checkbox" checked={chosen.includes(s.id)} onChange={(e) => setChosen(e.target.checked ? [...chosen, s.id] : chosen.filter((id) => id !== s.id))} /><span className="truncate" title={s.hostname}>{s.name}</span><span className="small muted">{s.status === 'ready' ? plural(s.tools?.length ?? 0, 'tool') : SERVER_STATES[s.status ?? ''] ?? ''}</span></label>)}</div>
        </>
      )}
    </Dialog>
  );
}

/* ---------- Settings ---------- */

function Settings({ portal }: { portal: McpPortal }) {
  const account = useAccount(), { path, refresh } = usePortal(portal.id), apps = useApps(), zones = useZones().data ?? [], [editing, setEditing] = useState(false), save = useSavePortal(portal.id, 'Setting saved', { overtaken: 'It is loaded again, so look at it first.' });
  const mode = CODE_MODES.find(([id]) => id === (portal.code_mode ?? 'opt_in'));
  const remove = useAction(async (zone: Zone | undefined) => {
    const left: string[] = [];
    await call({ method: 'DELETE', path });
    await forgetApp(account.id, apps.reload, { kind: 'portal', item: portal }).catch((e: Error) => left.push(`its application in Access (${e.message})`));
    // Only the record that leads to portals. Any other one with this name serves something else.
    if (zone) await findRecords(zone, portal.hostname).then(async (records) => { for (const r of records) if (r.type === 'CNAME' && r.content?.toLowerCase().replace(/\.$/, '') === TARGET) await call({ method: 'DELETE', path: `/zones/${zone.id}/dns_records/${r.id}` }); }).catch((e: Error) => left.push(`its DNS record (${e.message})`));
    if (left.length) toast.error(`The portal is deleted, but this is still there: ${left.join(' and ')}.`);
  }, { success: 'Portal deleted', refresh: [...refresh.slice(1), apps.key, dnsKey(account.id, portal.hostname)], needs: NEEDS, onDone: () => leave(['mcp', 'portals', portal.id], 'mcp', 'portals') });
  const askRemove = async () => {
    const zone = zoneFor(portal.hostname, zones);
    if (await ask({ title: `Delete the portal ${portal.name}?`, body: <>Everybody who uses <span className="mono">{addressOf(portal)}</span> loses all of its tools at once. Its application in Access, with the choice of who may use it, {zone ? 'and its DNS record are' : 'is'} deleted too. The servers stay. This cannot be undone.{!zone && ' The app does not find the domain in this account, so delete the DNS record of this address yourself.'}</>, action: 'Delete portal', typeToConfirm: portal.name.length <= 40 ? portal.name : 'delete' })) remove.mutate(zone);
  };
  return (
    <>
      <Card>
        <div className="setting"><div className="grow"><h3>Name and description</h3><p className="break">{portal.name}{portal.description && `. ${portal.description}`}</p></div><Button onClick={() => setEditing(true)}><Pencil size={14} /> Change</Button></div>
        <div className="setting"><div className="grow"><h3>Address</h3><p>Programs of your people know it, so it stays. For another address, make a new portal.</p></div><span className="mono break">{portal.hostname}</span></div>
        <div className="setting"><div className="grow"><h3>Tools as code</h3><p>{mode?.[2]} It saves room in the conversation if there are many tools.</p></div><select aria-label="Tools as code" value={mode?.[0]} disabled={save.isPending} onChange={(e) => save.mutate({ seen: portal, change: { code_mode: e.target.value } })}>{CODE_MODES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></div>
        <div className="setting"><div className="grow"><h3>Send all calls through Gateway</h3><p>Gateway writes them down and can look for confidential data, for every server in this portal. Servers that only know the old SSE way stop working.</p></div>
          <Switch label="Send all calls through Gateway" checked={!!portal.secure_web_gateway} disabled={save.isPending} onChange={async (on) => { if (await ask(on ? { title: `Send all calls of ${portal.name} through Gateway?`, body: 'Your policies in Gateway count for them, so some calls may be blocked. Servers that only know the old SSE way cannot be reached any more.', action: 'Turn on', safe: true } : { title: `Send the calls of ${portal.name} past Gateway?`, body: 'Gateway no longer writes them down and no longer looks for confidential data in them.', action: 'Turn off' })) save.mutate({ seen: portal, change: { secure_web_gateway: on } }); }} /></div>
      </Card>
      <Card><div className="setting"><div className="grow"><h3>Delete this portal</h3><p>Everybody loses its tools. The servers stay.</p></div><Button kind="danger" busy={remove.isPending} onClick={askRemove}><Trash2 size={14} /> Delete portal</Button></div></Card>
      <p className="small muted">{portal.created_at && <>Created <span title={dateTime(portal.created_at)}>{ago(portal.created_at)}</span></>}{portal.created_by && ` by ${portal.created_by}`}{portal.modified_at && <>, changed <span title={dateTime(portal.modified_at)}>{ago(portal.modified_at)}</span></>}</p>
      {editing && <NameDialog portal={portal} onClose={() => setEditing(false)} />}
    </>
  );
}

function NameDialog({ portal: given, onClose }: { portal: McpPortal; onClose: () => void }) {
  const portal = useOpened(given), [name, setName] = useState(portal.name), [about, setAbout] = useState(portal.description ?? ''), save = useSavePortal(portal.id, '', { overtaken: OPEN_AGAIN, inline: true }), { refresh } = usePortal(portal.id);
  return (
    <ChangeDialog title="Change name and description" action="Save" success="Changes saved" needs={NEEDS} refresh={refresh} onClose={onClose} problem={() => (!name.trim() ? 'Enter a name.' : null)} same={() => name.trim() === portal.name && about.trim() === (portal.description ?? '')} send={() => save.mutateAsync({ seen: portal, change: { name: name.trim(), description: about.trim() } })}>
      <Field label="Name"><input value={name} maxLength={350} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="Description" hint="Optional"><textarea rows={3} value={about} maxLength={512} onChange={(e) => setAbout(e.target.value)} /></Field>
    </ChangeDialog>
  );
}
