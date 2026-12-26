import { Plus } from 'lucide-react';
import { useState } from 'react';
import { rulesOf, type Policy } from '../lib/access-rules';
import { useAccount, useZones } from '../lib/account';
import { plural } from '../lib/ai-search';
import { call, enc, useAction } from '../lib/api';
import { CALLBACK, idFrom, MOST_PORTALS, NEW_SERVER, newPortalBody, newPortalProblem, newServerBody, newServerProblem, portalApp, serverApp, SIGN_INS, TARGET, type McpPortal, type McpServer, type NewServer } from '../lib/mcp';
import { go } from '../lib/route';
import { hostnameOf } from '../lib/tunnel';
import { Button, CopyButton, Dialog, Field, FormError, Switch } from '../ui/kit';
import { useResource } from '../ui/resource';
import { toast } from '../ui/toast';
import { LISTS, useRuleNames } from './access-parts';
import { appOf, basePath, NEEDS, PolicyPick, sureWho, useApps, usePortals, useServers } from './mcp-parts';
import { makeRecord } from './mcp-portal';

export function AddPortal() {
  const [open, setOpen] = useState(false), { rows } = usePortals(), full = (rows?.length ?? 0) >= MOST_PORTALS;
  return <><Button kind="primary" disabled={!rows || full} title={full ? `An account can have ${MOST_PORTALS} portals` : undefined} onClick={() => setOpen(true)}><Plus size={15} /> Add portal</Button>{open && <PortalDialog onClose={() => setOpen(false)} />}</>;
}
export function AddServer() {
  const [open, setOpen] = useState(false), { rows } = useServers();
  return <><Button kind="primary" disabled={!rows} onClick={() => setOpen(true)}><Plus size={15} /> Add server</Button>{open && <ServerDialog onClose={() => setOpen(false)} />}</>;
}

const usePolicies = (chosen: string[]) => { const rows = (useResource(LISTS.policies).query.data?.rows ?? []) as Policy[]; return { policies: rows.filter((p) => chosen.includes(p.id!)), names: useRuleNames(rulesOf(rows)) }; };

function PortalDialog({ onClose }: { onClose: () => void }) {
  const account = useAccount(), zones = useZones().data ?? [], portals = usePortals(), servers = useServers(), apps = useApps();
  const [name, setName] = useState(''), [ownId, setOwnId] = useState<string | null>(null), [sub, setSub] = useState('mcp'), [zone, setZone] = useState(''), [picked, setPicked] = useState<string[]>([]), [policies, setPolicies] = useState<string[]>([]), [tried, setTried] = useState(0);
  const domain = zones.find((z) => z.id === zone) ?? zones[0], form = { name, id: ownId ?? idFrom(name), hostname: domain ? hostnameOf(sub, domain.name) : '', servers: picked, policies };
  const wrong = !domain ? 'You need a domain on Cloudflare for the address of a portal.' : newPortalProblem(form, portals.rows ?? []), who = usePolicies(policies);
  const save = useAction(async () => {
    const taken = newPortalProblem(form, (await portals.reload()).rows as McpPortal[]);
    if (taken) throw new Error(taken);
    const { result } = await call<McpPortal>({ method: 'POST', path: `${basePath(account.id)}/portals`, body: newPortalBody(form, servers.rows ?? []) });
    const made = { ...form, ...result } as McpPortal, open: string[] = [];
    // The portal is there now. What does not work after this stands on its page, with a button to try it again.
    if (policies.length) await (async () => { if (!appOf((await apps.reload()).rows as never, { kind: 'portal', item: made })) await call({ method: 'POST', path: `/accounts/${account.id}/access/apps`, body: portalApp(made, policies) }); })().catch(() => open.push('who may use it'));
    await makeRecord(form.hostname, zones).catch(() => open.push('its DNS record'));
    if (open.length) toast.error(`The portal is there, but something is missing: ${open.join(' and ')}.`);
    onClose();
    go('mcp', 'portals', form.id);
  }, { success: 'Portal added', refresh: [portals.key, apps.key], needs: NEEDS, inline: true });
  const submit = async () => { if (save.isPending) return; setTried(tried + 1); if (!wrong && (!policies.length || (await sureWho(name.trim(), who.policies, who.names)))) save.mutate(); };
  return (
    <Dialog wide title="Add portal" stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={submit} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending}>Add portal</Button></>}>
      <div className="mcp-two">
        <Field label="Name"><input value={name} placeholder="Engineering" autoComplete="off" onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="ID" hint="It cannot be changed later."><input className="mono" value={form.id} spellCheck={false} onChange={(e) => setOwnId(e.target.value.trim())} /></Field>
        <Field label="Address" hint={domain && `People connect to https://${form.hostname}/mcp`}><input className="mono" value={sub} spellCheck={false} onChange={(e) => setSub(e.target.value)} /></Field>
        <Field label="On the domain" hint="The app creates the DNS record."><select value={domain?.id ?? ''} onChange={(e) => setZone(e.target.value)}>{zones.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}</select></Field>
      </div>
      {!!servers.rows?.length && <section className="stack tight"><h3>Servers</h3><div className="ac-pick">{servers.rows.map((s) => <label key={s.id}><input type="checkbox" checked={picked.includes(s.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, s.id] : picked.filter((id) => id !== s.id))} /><span className="truncate" title={s.hostname}>{s.name}</span><span className="small muted">{plural(s.tools?.length ?? 0, 'tool')}</span></label>)}</div><p className="small muted">All of their tools are on at first. You can choose afterwards.</p></section>}
      <section className="stack tight"><h3>Who may use it</h3><PolicyPick chosen={policies} onChange={setPolicies} />{!policies.length && <p className="small muted">Without a policy, nobody gets in. You can choose one later.</p>}</section>
      <FormError error={tried ? (wrong ?? save.error) : null} attempt={tried} />
      <p className="small muted">The DNS record is a CNAME that leads to <span className="mono">{TARGET}</span>.</p>
    </Dialog>
  );
}

function ServerDialog({ onClose }: { onClose: () => void }) {
  const account = useAccount(), servers = useServers(), apps = useApps(), [f, setF] = useState<NewServer>(NEW_SERVER), [ownId, setOwnId] = useState(false), [policies, setPolicies] = useState<string[]>([]), [tried, setTried] = useState(0);
  const set = (next: Partial<NewServer>) => setF({ ...f, ...next }), wrong = newServerProblem(f, (servers.rows ?? []).map((s) => s.id)), who = usePolicies(policies);
  const save = useAction(async () => {
    const taken = newServerProblem(f, ((await servers.reload()).rows as McpServer[]).map((s) => s.id));
    if (taken) throw new Error(taken);
    await call({ method: 'POST', path: `${basePath(account.id)}/servers`, body: newServerBody(f) });
    const made = { id: f.id, name: f.name.trim() } as McpServer;
    if (policies.length) await (async () => { if (!appOf((await apps.reload()).rows as never, { kind: 'server', item: made })) await call({ method: 'POST', path: `/accounts/${account.id}/access/apps`, body: serverApp(made, policies) }); })().catch((e: Error) => toast.error(`The server is there, but nobody may use it yet. ${e.message}`));
    // What it offers is read right away. An own sign-in has to come first with OAuth.
    if (f.sign !== 'oauth' && f.sign !== 'client') await call({ method: 'POST', path: `${basePath(account.id)}/servers/${enc(f.id)}/sync` }).catch(() => {});
    onClose();
    go('mcp', 'servers', f.id);
  }, { success: 'Server added', refresh: [servers.key, apps.key], needs: NEEDS, inline: true });
  const submit = async () => { if (save.isPending) return; setTried(tried + 1); if (!wrong && (!policies.length || (await sureWho(f.name.trim(), who.policies, who.names)))) save.mutate(); };
  return (
    <Dialog wide title="Add server" stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={submit} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending}>Add server</Button></>}>
      <Field label="Address of the server" hint="The full address of its MCP endpoint. Most end in /mcp."><input className="mono" value={f.url} placeholder="https://docs.example.com/mcp" spellCheck={false} onChange={(e) => set({ url: e.target.value })} /></Field>
      <div className="mcp-two">
        <Field label="Name"><input value={f.name} placeholder="Documentation" autoComplete="off" onChange={(e) => set({ name: e.target.value, ...(ownId ? {} : { id: idFrom(e.target.value) }) })} /></Field>
        <Field label="ID" hint="Short is good: it stands in front of every tool."><input className="mono" value={f.id} spellCheck={false} onChange={(e) => { setOwnId(true); set({ id: e.target.value.trim() }); }} /></Field>
      </div>
      <section className="stack tight"><h3>What the server asks for</h3><div className="ac-kinds" role="group" aria-label="What the server asks for">{SIGN_INS.map(([id, label, about]) => <button key={id} type="button" aria-pressed={f.sign === id} onClick={() => set({ sign: id })}><b>{label}</b><span className="small muted">{about}</span></button>)}</div></section>
      {f.sign === 'oauth' && <p className="muted small">After this, somebody has to sign in once in the Cloudflare dashboard, so that Cloudflare can read the tools.</p>}
      {f.sign === 'token' && <Field label="Token" hint="Without the word Bearer. Cloudflare never shows it again."><input type="password" value={f.token} autoComplete="off" onChange={(e) => set({ token: e.target.value })} /></Field>}
      {f.sign === 'headers' && <Field label="Headers" hint="One per line. Cloudflare never shows them again."><textarea rows={3} className="mono" value={f.headers} placeholder="X-Api-Key: abc" spellCheck={false} onChange={(e) => set({ headers: e.target.value })} /></Field>}
      {f.sign === 'client' && (
        <>
          <div className="stack tight"><p className="muted small">Enter this address as an allowed redirect at the provider first:</p><div className="inset row"><span className="mono break grow">{CALLBACK}</span><CopyButton text={CALLBACK} label="Copy redirect address" /></div></div>
          <div className="mcp-two">
            <Field label="Address for signing in" hint="Also called authorization endpoint"><input className="mono" value={f.authorize} spellCheck={false} placeholder="https://login.example.com/authorize" onChange={(e) => set({ authorize: e.target.value })} /></Field>
            <Field label="Address for tokens" hint="Also called token endpoint"><input className="mono" value={f.tokenUrl} spellCheck={false} placeholder="https://login.example.com/token" onChange={(e) => set({ tokenUrl: e.target.value })} /></Field>
            <Field label="Client ID"><input className="mono" value={f.clientId} spellCheck={false} onChange={(e) => set({ clientId: e.target.value })} /></Field>
            <Field label="Client secret"><input type="password" value={f.secret} autoComplete="off" onChange={(e) => set({ secret: e.target.value })} /></Field>
          </div>
          <Field label="Scopes" hint="Optional, with spaces between them"><input className="mono" value={f.scope} spellCheck={false} onChange={(e) => set({ scope: e.target.value })} /></Field>
        </>
      )}
      <div className="check-row"><label className="check"><Switch label="The server is in a private network" checked={f.gateway} onChange={(gateway) => set({ gateway })} /> It is in a private network behind a tunnel, so go there through Gateway</label></div>
      <section className="stack tight"><h3>Who may use it</h3><PolicyPick chosen={policies} onChange={setPolicies} />{!policies.length && <p className="small muted">Without a policy, nobody sees it in a portal. You can choose one later.</p>}</section>
      <FormError error={tried ? (wrong ?? save.error) : null} attempt={tried} />
    </Dialog>
  );
}
