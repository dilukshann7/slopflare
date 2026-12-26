import { Info, KeyRound, Pencil, RefreshCw, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { SERVER_STATES, SIGN_IN } from '../data/mcp';
import { useAccount } from '../lib/account';
import { plural } from '../lib/ai-search';
import { call, CfError, useAction } from '../lib/api';
import { differences, useOpened } from '../lib/careful';
import { ago, dateTime, num } from '../lib/format';
import { leave, useLeaveGuard } from '../lib/leave';
import { capabilities, clientSecret, credentialProblem, credentials, NEW_SERVER, replaceable, serverBody, serverOwn, serverState, type McpServer, type NewServer, type Own } from '../lib/mcp';
import type { Row } from '../lib/resource';
import { go } from '../lib/route';
import { Tile } from '../ui/figures';
import { ask, Async, Button, Card, CopyButton, Empty, Field, FormError, Page, Segmented, Switch, Tabs } from '../ui/kit';
import { toast } from '../ui/toast';
import { ChangeDialog } from './compute-forms';
import { Calls, forgetApp, NEEDS, OPEN_AGAIN, OpenDashboard, TroubleBox, useApps, useDays, usePortals, useServer, useSync, WhoMay } from './mcp-parts';
import { Capabilities, countOn, toolWords } from './mcp-tools';
import type { ItemProps } from './registry';

type Tab = 'overview' | 'tools' | 'people' | 'settings';
const TABS: [Tab, string][] = [['overview', 'Overview'], ['tools', 'Tools'], ['people', 'Who may use it'], ['settings', 'Settings']];

/** Writes a change of a server that was made while it looked like `seen`. It is read again right before, so that a change made elsewhere is not lost. */
function useSaveServer(id: string, success: string, { overtaken, ...options }: { /** What helps if somebody else was faster. */ overtaken: string; onDone?: () => void; inline?: boolean }) {
  const { path, load, refresh } = useServer(id);
  return useAction(async ({ seen, change }: { seen: McpServer; change: Row }) => {
    const now = await load();
    if (serverState(now) !== serverState(seen)) throw new Error(`This server was changed elsewhere after you opened it, so nothing was saved. ${overtaken}`);
    await call({ method: 'PUT', path, body: serverBody(now, change) });
  }, { success, refresh, needs: NEEDS, ...options });
}

export function ServerPage({ id, tab: at }: ItemProps) {
  const { query } = useServer(id), server = query.data, tab = TABS.find(([t]) => t === at)?.[0] ?? 'overview', [days, picker] = useDays();
  const gone = query.error instanceof CfError && query.error.status === 404;
  return (
    <Page
      title={server?.name ?? (gone ? 'Server' : '\u00a0')} back={{ label: 'Servers', onClick: () => go('mcp', 'servers') }} part={tab === 'overview' ? undefined : TABS.find(([t]) => t === tab)![1]}
      sub={server && <span className="row"><span className="stat-pill">{SERVER_STATES[server.status ?? ''] ?? 'Unknown state'}</span><span className="mono truncate">{server.hostname}</span><CopyButton text={server.hostname} label="Copy address" /></span>}
      actions={server && (tab === 'overview' ? picker : tab === 'tools' && <SyncButton server={server} />)}
    >
      {gone ? <Card><Empty title="This server no longer exists" action={<Button onClick={() => go('mcp', 'servers')}>Show all servers</Button>}>It may have been deleted since the list was loaded.</Empty></Card> : (
        <>
          <Tabs value={tab} tabs={TABS} onChange={(t) => go('mcp', 'servers', id, t)} />
          <Async query={query} bare needs={NEEDS} rows={6}>
            {(s) => <div className="stack">{tab !== 'settings' && tab !== 'people' && <TroubleBox server={s} />}{tab === 'overview' ? <Overview server={s} days={days} /> : tab === 'tools' ? <Tools server={s} /> : tab === 'people' ? <WhoMay kind="server" item={s} /> : <Settings server={s} />}</div>}
          </Async>
        </>
      )}
    </Page>
  );
}

function SyncButton({ server }: { server: McpServer }) {
  const sync = useSync(server);
  return <Button busy={sync.isPending} onClick={() => sync.mutate()}>{!sync.isPending && <RefreshCw size={14} />} Read tools again</Button>;
}

/** Portals that offer this server. */
const useOffered = (id: string) => usePortals().rows?.filter((p) => p.servers?.some((s) => (s.server_id ?? s.id) === id));

function Overview({ server, days }: { server: McpServer; days: number }) {
  const portals = useOffered(server.id), tools = capabilities(server.tools, serverOwn(server.updated_tools)), prompts = capabilities(server.prompts, serverOwn(server.updated_prompts));
  return (
    <>
      <div className="tiles">
        <Tile label="Tools" value={num(countOn(tools))} note={countOn(tools) < tools.length ? `${num(tools.length - countOn(tools))} more ${tools.length - countOn(tools) === 1 ? 'is' : 'are'} off everywhere` : prompts.length ? `And ${plural(countOn(prompts), 'prompt')}` : 'All of them are on'} />
        <Tile label="Tools read" value={server.last_successful_sync ? ago(server.last_successful_sync) : 'Never'} note={server.last_successful_sync ? dateTime(server.last_successful_sync) : 'Cloudflare does not know its tools'} />
        <Tile label="Asks for" value={SIGN_IN[server.auth_type] ?? server.auth_type} note={server.auth_type === 'oauth' ? 'People or Cloudflare sign in there' : server.auth_type === 'bearer' ? 'Cloudflare sends it with every request' : 'Anybody who knows the address can use it'} />
      </div>
      <Calls scope={{ server: server.id }} days={days} />
      <Card title="Offered in">
        {!portals?.length ? <Empty title="In no portal yet" action={<Button onClick={() => go('mcp', 'portals')}>Show portals</Button>}>People get its tools only through a portal. Open one, and add this server there.</Empty> : (
          <div className="table-wrap"><table><thead><tr><th>Portal</th><th>Address</th></tr></thead><tbody>{portals.map((p) => <tr key={p.id}><td><button type="button" className="link" onClick={() => go('mcp', 'portals', p.id, 'servers')}>{p.name}</button></td><td className="mono">{p.hostname}</td></tr>)}</tbody></table></div>
        )}
      </Card>
    </>
  );
}

/* ---------- Tools ---------- */

function Tools({ server }: { server: McpServer }) {
  // The server is loaded again in the background, but a draft belongs to the server that it was made from.
  const [draft, setDraft] = useState<{ tools: Own[]; prompts: Own[]; seen: McpServer } | null>(null), [kind, setKind] = useState<'tools' | 'prompts'>('tools'), seen = draft?.seen ?? server;
  const first = { tools: serverOwn(seen.updated_tools), prompts: serverOwn(seen.updated_prompts) }, now = draft ?? first, body = ({ tools, prompts }: typeof first) => ({ updated_tools: tools, updated_prompts: prompts });
  // An empty list clears everything, so a list that nobody touched stays out.
  const change = draft && differences(body(first), body(draft)), dirty = !!draft, latest = useRef(dirty), portals = useOffered(server.id) ?? [];
  latest.current = dirty;
  useLeaveGuard(() => latest.current, { title: `Leave ${server.name} without saving?`, body: 'Its tools stay as they were.', action: 'Leave' });
  const save = useSaveServer(server.id, 'Tools saved', { overtaken: 'Discard your changes to see it as it is now.', inline: true, onDone: () => setDraft(null) }), forget = () => { setDraft(null); save.reset(); };
  const choose = (own: Own[]) => { const next = { tools: now.tools, prompts: now.prompts, [kind]: own }; if (Object.keys(differences(body(first), body(next))).length) setDraft({ ...next, seen }); else forget(); };
  const list = { tools: capabilities(server.tools, now.tools), prompts: capabilities(server.prompts, now.prompts) }, before = { tools: capabilities(server.tools, first.tools), prompts: capabilities(server.prompts, first.prompts) };
  return (
    <>
      <Card title={<><h2>What it offers</h2><span className="count">{toolWords(list.tools, list.prompts)}</span></>} actions={!!list.prompts.length && <Segmented label="Kind" value={kind} onChange={setKind} options={[['tools', 'Tools'], ['prompts', 'Prompts']]} />}>
        <p className="mcp-lead muted">{portals.length ? `What you change here counts in ${portals.length === 1 ? portals[0].name : `all ${portals.length} portals`}, unless a portal says something else.` : 'What you change here counts in every portal, unless a portal says something else.'}</p>
        <Capabilities key={kind} kind={kind} server={server.id} list={list[kind]} before={before[kind]} own={now[kind]} disabled={save.isPending} onChange={choose} />
      </Card>
      {dirty && (
        <div className="ac-save" role="status">
          <span className="grow"><b>Nothing is saved yet.</b> {toolWords(list.tools, list.prompts)} will be on. People see it the next time they connect.<FormError error={save.error} attempt={save.submittedAt} /></span>
          <span className="row"><Button disabled={save.isPending} onClick={forget}>Discard</Button><Button kind="primary" busy={save.isPending} onClick={() => save.mutate({ seen, change: change! })}>Save tools</Button></span>
        </div>
      )}
    </>
  );
}

/* ---------- Settings ---------- */

function Settings({ server }: { server: McpServer }) {
  const account = useAccount(), { path, refresh } = useServer(server.id), apps = useApps(), portals = useOffered(server.id) ?? [], [open, setOpen] = useState<'name' | 'credentials' | null>(null), close = () => setOpen(null);
  const gateway = useSaveServer(server.id, 'Setting saved', { overtaken: 'It is loaded again, so look at it first.' }), can = replaceable(server), known = !!server.auth_config_summary?.config;
  const remove = useAction(async () => {
    await call({ method: 'DELETE', path });
    await forgetApp(account.id, apps.reload, { kind: 'server', item: server }).catch((e: Error) => toast.error(`The server is deleted, but its application in Access is still there. ${e.message}`));
  }, { success: 'Server deleted', refresh: [...refresh.slice(1), apps.key], needs: NEEDS, onDone: () => leave(['mcp', 'servers', server.id], 'mcp', 'servers') });
  const askRemove = async () => {
    if (await ask({ title: `Delete the server ${server.name}?`, action: 'Delete server', typeToConfirm: server.name.length <= 40 ? server.name : 'delete', body: <>{portals.length ? <>People lose its tools at once in: <b>{portals.map((p) => p.name).join(', ')}</b>. </> : 'It is in no portal. '}Cloudflare forgets its credentials, and its application in Access is deleted too. The server itself goes on running.</> })) remove.mutate();
  };
  return (
    <>
      <Card>
        <div className="setting"><div className="grow"><h3>Name and description</h3><p className="break">{server.name}{server.description && `. ${server.description}`}</p></div><Button onClick={() => setOpen('name')}><Pencil size={14} /> Change</Button></div>
        <div className="setting"><div className="grow"><h3>ID</h3><p>It stands in front of every tool and cannot be changed.</p></div><span className="mono">{server.id}</span></div>
        <div className="setting"><div className="grow"><h3>Address</h3><p className="mono break">{server.hostname}</p></div></div>
        <div className="setting"><div className="grow"><h3>Credentials</h3><p>{can === 'token' ? 'Cloudflare stores them and never shows them.' : can === 'secret' ? 'An OAuth client of your own. Cloudflare never shows its secret.' : server.auth_type === 'oauth' ? 'Cloudflare registered itself. A new sign-in works only in the dashboard.' : 'The server asks for none.'}</p></div>
          {can && (can === 'token' || known) ? <Button onClick={() => setOpen('credentials')}><KeyRound size={14} /> Replace</Button> : server.auth_type === 'oauth' && <OpenDashboard>Sign in again</OpenDashboard>}</div>
        <div className="setting"><div className="grow"><h3>Send its traffic through Gateway</h3><p>Gateway writes it down and can look for confidential data. A server in a private network needs this.</p></div>
          <Switch label="Send its traffic through Gateway" checked={!!server.secure_web_gateway} disabled={gateway.isPending} onChange={async (on) => { if (on || (await ask({ title: `Send the traffic of ${server.name} past Gateway?`, body: 'Gateway no longer writes it down and no longer looks for confidential data in it. A server in a private network cannot be reached any more.', action: 'Turn off' }))) gateway.mutate({ seen: server, change: { secure_web_gateway: on } }); }} /></div>
      </Card>
      <Card><div className="setting"><div className="grow"><h3>Delete this server</h3><p>{portals.length ? `${portals.length === 1 ? portals[0].name : `${portals.length} portals`} would lose its tools` : 'It is in no portal'}</p></div><Button kind="danger" busy={remove.isPending} onClick={askRemove}><Trash2 size={14} /> Delete server</Button></div></Card>
      <p className="small muted">{server.created_at && <>Added <span title={dateTime(server.created_at)}>{ago(server.created_at)}</span></>}{server.created_by && ` by ${server.created_by}`}{server.modified_at && <>, changed <span title={dateTime(server.modified_at)}>{ago(server.modified_at)}</span></>}</p>
      {open === 'name' && <NameDialog server={server} onClose={close} />}
      {open === 'credentials' && <CredentialsDialog server={server} what={can!} onClose={close} />}
    </>
  );
}

function NameDialog({ server: given, onClose }: { server: McpServer; onClose: () => void }) {
  const server = useOpened(given), [name, setName] = useState(server.name), [about, setAbout] = useState(server.description ?? ''), save = useSaveServer(server.id, '', { overtaken: OPEN_AGAIN, inline: true }), { refresh } = useServer(server.id);
  return (
    <ChangeDialog title="Change name and description" action="Save" success="Changes saved" needs={NEEDS} refresh={refresh} onClose={onClose} problem={() => (!name.trim() ? 'Enter a name.' : null)} same={() => name.trim() === server.name && about.trim() === (server.description ?? '')} send={() => save.mutateAsync({ seen: server, change: { name: name.trim(), description: about.trim() || null } })}>
      <Field label="Name"><input value={name} maxLength={350} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="Description" hint="Optional"><textarea rows={3} value={about} maxLength={512} onChange={(e) => setAbout(e.target.value)} /></Field>
    </ChangeDialog>
  );
}

/** The old values are never shown, and the new ones are gone with the window. */
function CredentialsDialog({ server: given, what, onClose }: { server: McpServer; what: 'token' | 'secret'; onClose: () => void }) {
  const server = useOpened(given), [f, setF] = useState<NewServer>({ ...NEW_SERVER, sign: 'token' }), set = (next: Partial<NewServer>) => setF({ ...f, ...next }), { refresh } = useServer(server.id), save = useSaveServer(server.id, '', { overtaken: OPEN_AGAIN, inline: true }), sync = useSync(server);
  const send = async () => { await save.mutateAsync({ seen: server, change: what === 'secret' ? clientSecret(server, f.secret) : credentials(f) }); sync.mutate(); };
  return (
    <ChangeDialog title={what === 'secret' ? 'Replace client secret' : 'Replace credentials'} action="Replace" success="Credentials replaced" needs={NEEDS} refresh={refresh} onClose={onClose} problem={() => (what === 'secret' ? (f.secret.trim() ? null : 'Enter the new client secret.') : credentialProblem(f))} send={send}>
      <div className="note-box"><Info size={16} /><div>The new value counts at once, for everybody. If it is wrong, the tools of this server stop working.</div></div>
      {what === 'secret' ? <Field label="New client secret"><input type="password" value={f.secret} autoComplete="off" onChange={(e) => set({ secret: e.target.value })} /></Field> : (
        <>
          <Field label="What the server asks for"><select value={f.sign} onChange={(e) => set({ sign: e.target.value as NewServer['sign'] })}><option value="token">A token</option><option value="headers">Own headers</option></select></Field>
          {f.sign === 'token' ? <Field label="New token"><input type="password" value={f.token} autoComplete="off" onChange={(e) => set({ token: e.target.value })} /></Field> : <Field label="New headers" hint="One per line. They replace all old ones."><textarea rows={3} className="mono" value={f.headers} placeholder="X-Api-Key: abc" spellCheck={false} onChange={(e) => set({ headers: e.target.value })} /></Field>}
        </>
      )}
    </ChangeDialog>
  );
}

