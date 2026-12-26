import { ArrowDown, ArrowUp, ExternalLink, Pencil, Plus, Share2, Trash2, Wrench } from 'lucide-react';
import { useMemo, useRef, useState, type ComponentType } from 'react';
import { CLOSED, countsInOrder, has, hasOwn, inOrder, isClosed, links, moved, placesOf, placeWords, signInOnly, typeName, type App } from '../lib/access-apps';
import { rulesOf, saysState, stateOf, type Policy } from '../lib/access-rules';
import { useAccount } from '../lib/account';
import { bridge, call, CfError, enc, useAction, useApi } from '../lib/api';
import { figures } from '../lib/data-metrics';
import { num } from '../lib/format';
import { useLeaveGuard } from '../lib/leave';
import { go } from '../lib/route';
import { RangePicker, useRange } from '../ui/figures';
import { ask, Async, Button, Card, Dialog, Empty, FormError, IconButton, Page, SearchBox, Tabs } from '../ui/kit';
import { useResource } from '../ui/resource';
import { AppConnection, AppLogin, AppLook, AppSettings } from './access-app-settings';
import { appKey, useApp, useSaveApp, type AppTabProps } from './access-app-parts';
import { RANGES, SignInFigures } from './access-figures';
import { SignInLog } from './access-log';
import { APPS_NEED, Gone, LISTS, PolicyDialog, PolicyLine, PolicyTest, useRuleNames, WhoGetsIn } from './access-parts';
import type { ItemProps } from './registry';

interface AppTab { id: string; label: string; body: ComponentType<AppTabProps>; when?: (app: App) => boolean }
const signs = (app: App) => app.type !== 'bookmark';
const TABS: AppTab[] = [
  { id: 'overview', label: 'Overview', body: Overview },
  { id: 'policies', label: 'Policies', body: Policies },
  { id: 'sign-ins', label: 'Sign-ins', body: ({ app }) => <SignInLog app={app.id} />, when: signs },
  { id: 'connection', label: 'Connection', body: AppConnection, when: (a) => ['saas', 'ssh', 'infrastructure'].includes(a.type) },
  { id: 'login', label: 'Login', body: AppLogin, when: (a) => has(a, 'allowed_idps') || has(a, 'session_duration') },
  { id: 'appearance', label: 'Appearance', body: AppLook, when: (a) => has(a, 'logo_url') || has(a, 'custom_pages') },
  { id: 'settings', label: 'Settings', body: AppSettings },
];

/** The tools behind an application that belongs to an MCP portal. */
function ToMcp({ app }: { app: App }) {
  const server = app.destinations?.find((d) => d.type === 'via_mcp_server_portal')?.mcp_server_id;
  return <Button onClick={() => (server ? go('mcp', 'servers', server) : go('mcp', app.type === 'mcp' ? 'servers' : 'portals'))}><Wrench size={14} /> {server ? 'Open MCP server' : app.type === 'mcp' ? 'MCP servers' : 'MCP portals'}</Button>;
}

/** One application of Access. */
export function AppPage({ id, tab: at }: ItemProps) {
  const { query } = useApp(id), app = query.data, [range, setRange] = useRange('access', '7d');
  const tabs = TABS.filter((t) => !app || !t.when || t.when(app)), tab = tabs.find((t) => t.id === at) ?? tabs[0], Body = tab.body;
  const gone = query.error instanceof CfError && query.error.status === 404, first = app && placesOf(app).find((p) => (p.type ?? 'public') === 'public')?.uri, address = app?.type === 'bookmark' ? app.domain : first;
  return (
    <Page
      title={app ? app.name || app.domain || app.id : gone ? 'Application' : '\u00a0'} back={{ label: 'Applications', onClick: () => go('access', 'apps') }} part={at && tab.id !== 'overview' ? tab.label : undefined}
      sub={app && `${typeName(app.type)}${address ? `, ${address.replace(/^https:\/\//, '')}` : app.type === 'self_hosted' ? `, ${placeWords(placesOf(app)[0] ?? {}).title}` : ''}`}
      actions={app && <>{tab.id === 'overview' && signs(app) && <RangePicker value={RANGES.includes(range) ? range : '7d'} onChange={setRange} options={RANGES} />}{app.type === 'mcp' || app.type === 'mcp_portal' ? <ToMcp app={app} /> : null}{address && !address.includes('*') && app.type !== 'infrastructure' && <Button onClick={() => bridge.openExternal(/^https?:/.test(address) ? address.replace(/^http:/, 'https:') : `https://${address}`)}><ExternalLink size={14} /> Open</Button>}</>}
    >
      {gone ? <Card><Gone what="application" list="apps" /></Card> : (
        <>
          <Tabs tabs={tabs.map((t): [string, string] => [t.id, t.label])} value={tab.id} onChange={(t) => go('access', 'apps', id, t)} />
          <Async query={query} bare needs={APPS_NEED} rows={8}>{(a) => <div className="stack">{isClosed(a) && tab.id !== 'overview' && tab.id !== 'sign-ins' && <div className="note-box"><div>{CLOSED} <button type="button" className="link go" onClick={() => bridge.openExternal('https://one.dash.cloudflare.com/')}>Open Cloudflare</button></div></div>}<Body key={tab.id} app={a} range={RANGES.includes(range) ? range : '7d'} /></div>}</Async>
        </>
      )}
    </Page>
  );
}

/* ---------- Overview ---------- */

function Overview({ app, range }: AppTabProps) {
  const policies = app.policies ?? [], names = useRuleNames(rulesOf(policies));
  const bypass = policies.some((p) => p.decision === 'bypass');
  return (
    <>
      <Card title={app.type === 'bookmark' ? 'Who sees it' : 'Who can open it'} actions={<Button onClick={() => go('access', 'apps', app.id, 'policies')}>Change who can</Button>} pad><WhoGetsIn policies={policies} names={names} bookmark={app.type === 'bookmark'} /></Card>
      {signs(app) && <SignInFigures range={range} app={app.id} empty={bypass ? 'A policy lets people through without signing in. Cloudflare does not count those visits.' : 'As soon as somebody opens this application, you see here how often, who and from where.'} />}
    </>
  );
}

/* ---------- Policies ---------- */

const MONTH = 30;
/** How many sign-ins each policy let in, by its ID. */
function useApproved(app: string) {
  const account = useAccount();
  return useApi(['access-approved', account.id, app], async () => {
    const data = await figures<{ policies: { count: number; dimensions: { approvingPolicyId: string } }[] }>(account.id, `query AccessApproved($account: string!, $app: string!, $since: Time!) {
      viewer { accounts(filter: { accountTag: $account }) {
        policies: accessLoginRequestsAdaptiveGroups(limit: 100, filter: { appId: $app, isSuccessfulLogin: 1, datetime_geq: $since }, orderBy: [count_DESC]) { count dimensions { approvingPolicyId } }
      } }
    }`, { app, since: new Date(Date.now() - MONTH * 86_400_000).toISOString() });
    return Object.fromEntries((data?.policies ?? []).map((g) => [g.dimensions.approvingPolicyId, g.count]));
  });
}

/** Stands for a policy of which only the ID is known, so nobody can say whom it lets in. */
const NOT_LOADED = (id: string): Policy => ({ id, name: id, decision: 'allow', include: [{}] });

function Policies({ app }: AppTabProps) {
  const account = useAccount(), path = `/accounts/${account.id}/access/apps/${enc(app.id)}/policies`, all = useResource(LISTS.policies), rows = all.query.data?.rows as Policy[] | undefined;
  const now = inOrder(app), own = hasOwn(app), servers = app.type === 'infrastructure', closed = isClosed(app);
  /** Shared policies are put together here and saved at once. `seen` is the application as it was before the first change, and what is saved is compared with that. */
  const [draft, setDraft] = useState<{ ids: string[]; seen: App } | null>(null), ids = draft?.ids, [open, setOpen] = useState<{ kind: 'edit'; id: string } | { kind: 'new' } | { kind: 'choose' } | null>(null);
  const list = useMemo(() => (ids ?? now.map((p) => p.id!)).map((id, i): Policy => ({ ...(now.find((p) => p.id === id) ?? rows?.find((p) => p.id === id) ?? NOT_LOADED(id)), precedence: ids ? i + 1 : now[i].precedence })), [ids, app, rows]);
  const names = useRuleNames(rulesOf(list)), approved = useApproved(app.id), dirty = !!ids && JSON.stringify(ids) !== JSON.stringify(now.map((p) => p.id)), latest = useRef(dirty);
  latest.current = dirty;
  useLeaveGuard(() => latest.current, { title: `Leave ${app.name} without saving?`, body: 'The policies stay as they were.', action: 'Leave' });
  const save = useSaveApp(app.id, 'Policies saved', { inline: true, onDone: () => setDraft(null), onMoved: () => setDraft(null) });
  const setIds = (next: string[]) => { if (!draft) save.reset(); setDraft((old) => ({ ids: next, seen: old?.seen ?? app })); };
  const key = appKey(account.id, app.id);
  const remove = useAction((id: string) => call({ method: 'DELETE', path: `${path}/${enc(id)}` }), { success: 'Policy deleted', refresh: [key, all.key], needs: APPS_NEED });
  const share = useAction((id: string) => call({ method: 'PUT', path: `${path}/${enc(id)}/make_reusable`, body: {} }), { success: 'Other applications can use this policy now', refresh: [key, all.key], needs: APPS_NEED });
  const state = stateOf(list, names), before = stateOf(now, names);
  const submit = async () => {
    const risky = state !== 'limited' && !(app.type === 'bookmark' && state === 'closed');
    if (!risky || (await ask({ title: `Save the policies of ${app.name}?`, body: <div className="stack tight"><p>{saysState(list, names)[2]}</p><p>The change counts at once.{state === 'closed' && ' People who are in stay in until their session ends.'}</p></div>, action: 'Save policies' }))) save.mutate({ change: { policies: links(draft!.ids) }, seen: draft!.seen });
  };
  const askRemove = async (p: Policy) => {
    const rest = now.filter((x) => x.id !== p.id), then = stateOf(rest, names);
    if (await ask({ title: `Delete ${p.name}?`, body: `This policy belongs to ${app.name} alone, so its rules are lost. ${then === before ? '' : saysState(rest, names)[2]}`, action: 'Delete policy' })) remove.mutate(p.id!);
  };
  const forget = (id: string) => setIds(list.map((p) => p.id!).filter((x) => x !== id));
  const move = (from: number, by: number) => setIds(moved(list.map((p) => p.id!), from, from + by));
  const odd = signInOnly(app.type) ? list.filter((p) => p.decision === 'bypass' || p.decision === 'non_identity') : [];
  return (
    <>
      <Card title={<><h2>Policies</h2>{list.length > 0 && <span className="count">{list.length}</span>}</>} actions={!closed && <>{!own && <Button disabled={!rows || save.isPending} onClick={() => setOpen({ kind: 'choose' })}>Choose a policy</Button>}<Button kind={list.length ? undefined : 'primary'} disabled={save.isPending} onClick={() => setOpen({ kind: 'new' })}><Plus size={14} /> New policy</Button></>}>
        {list.length > 0 && <div className="ac-pad"><WhoGetsIn brief policies={list} names={names} bookmark={app.type === 'bookmark'} /></div>}
        {!list.length ? <Empty title={app.type === 'bookmark' ? 'No policy, so everybody sees it' : 'No policy, so nobody gets in'}>{app.type === 'bookmark' ? 'Add a policy to show this link only to some people.' : 'Choose a policy that you already have, or make a new one. Access lets nobody in by itself.'}</Empty> : (
          <div>
            {list.map((p, i) => {
              const count = approved.data?.[p.id!];
              return (
                <PolicyLine key={p.id} policy={p} names={names}>
                  {approved.data && !dirty && p.decision !== 'deny' && p.decision !== 'bypass' && <span className="ac-count">{count ? <><b>{num(count)}</b> let in, {MONTH} days</> : `Nobody let in, ${MONTH} days`}</span>}
                  {!closed && (
                    <span className="row">
                      {!own && list.length > 1 && <><IconButton label={`Move ${p.name} up`} disabled={i === 0 || save.isPending} onClick={() => move(i, -1)}><ArrowUp size={15} /></IconButton><IconButton label={`Move ${p.name} down`} disabled={i === list.length - 1 || save.isPending} onClick={() => move(i, 1)}><ArrowDown size={15} /></IconButton></>}
                      {own && !servers && p.reusable === false && <IconButton label={`Let other applications use ${p.name}`} onClick={async () => { if (await ask({ title: `Let other applications use ${p.name}?`, body: 'The policy moves to the list of policies, and nothing changes for the people. It cannot be moved back.', action: 'Share policy', safe: true })) share.mutate(p.id!); }}><Share2 size={15} /></IconButton>}
                      <IconButton label={`Edit ${p.name}`} onClick={() => setOpen({ kind: 'edit', id: p.id! })}><Pencil size={15} /></IconButton>
                      {own ? <IconButton danger label={`Delete ${p.name}`} onClick={() => askRemove(p)}><Trash2 size={15} /></IconButton> : <IconButton danger label={`Take ${p.name} out of this application`} disabled={save.isPending} onClick={() => forget(p.id!)}><Trash2 size={15} /></IconButton>}
                    </span>
                  )}
                </PolicyLine>
              );
            })}
          </div>
        )}
        {odd.length > 0 && <div className="ac-pad"><div className="trust-warn">Only policies that ask for a sign-in work here. Cloudflare does not let anybody in without one to {typeName(app.type)}.</div></div>}
        {list.length > 1 && <p className="ac-pad small muted">{countsInOrder(list) ? 'Cloudflare looks at them from top to bottom, and the first one that matches decides.' : 'Policies without a sign-in are looked at first, wherever they stand. Then the others from top to bottom, and the first one that matches decides.'}{own && !servers && ' These policies belong to this application alone. Share them to change their order.'}</p>}
      </Card>
      {!dirty && save.error && <div className="ac-save"><span className="grow"><FormError error={save.error} attempt={save.submittedAt} /></span><Button onClick={() => save.reset()}>Close</Button></div>}
      {dirty && (
        <div className="ac-save" role="status">
          <span className="grow"><b>Nothing is saved yet.</b> {app.type === 'bookmark' && state === 'closed' ? 'Everybody sees this link then.' : saysState(list, names)[2]}<FormError error={save.error} attempt={save.submittedAt} /></span>
          <span className="row"><Button disabled={save.isPending} onClick={() => { setDraft(null); save.reset(); }}>Discard</Button><Button kind="primary" busy={save.isPending} onClick={submit}>Save policies</Button></span>
        </div>
      )}
      {list.length > 0 && !servers && <Card title="Test with your people" pad><PolicyTest of={JSON.stringify(list.map((p) => [p.id, p.updated_at]))} policies={() => list.map((p) => (p.reusable === false ? { name: p.name, decision: p.decision, include: p.include ?? [], exclude: p.exclude ?? [], require: p.require ?? [] } : p.id!))} /></Card>}
      {open?.kind === 'edit' && <PolicyDialog id={open.id} owner={own ? { id: app.id, name: app.name ?? '', servers } : undefined} refresh={[key]} onClose={() => setOpen(null)} />}
      {open?.kind === 'new' && <PolicyDialog owner={own ? { id: app.id, name: app.name ?? '', servers } : undefined} refresh={[key]} onSaved={(id) => { if (!own) setIds([...list.map((p) => p.id!), id]); }} onClose={() => setOpen(null)} />}
      {open?.kind === 'choose' && <Choose rows={(rows ?? []).filter((r) => !list.some((p) => p.id === r.id))} onChoose={(id) => { setIds([...list.map((p) => p.id!), id]); setOpen(null); }} onNew={() => setOpen({ kind: 'new' })} onClose={() => setOpen(null)} />}
    </>
  );
}

/** Shared policies that the application does not have yet. */
function Choose({ rows, onChoose, onNew, onClose }: { rows: Policy[]; onChoose: (id: string) => void; onNew: () => void; onClose: () => void }) {
  const [text, setText] = useState(''), names = useRuleNames(rulesOf(rows)), found = rows.filter((r) => !text.trim() || JSON.stringify(r).toLowerCase().includes(text.trim().toLowerCase()));
  return (
    <Dialog wide title="Choose a policy" onClose={onClose} footer={<><Button className="left" onClick={onNew}><Plus size={14} /> New policy</Button><Button onClick={onClose}>Cancel</Button></>}>
      <p className="muted">Several applications can share a policy. A change of it counts in all of them.</p>
      {rows.length > 6 && <SearchBox value={text} onChange={setText} placeholder="Filter policies" />}
      {!rows.length ? <Empty title="There is no other policy yet">Make a new one for this application.</Empty> : !found.length ? <Empty title={`Nothing matches “${text}”`} /> : <div>{found.map((p) => <PolicyLine key={p.id} policy={p} names={names}><Button aria-label={`Use ${p.name}`} onClick={() => onChoose(p.id!)}>Use</Button></PolicyLine>)}</div>}
    </Dialog>
  );
}
