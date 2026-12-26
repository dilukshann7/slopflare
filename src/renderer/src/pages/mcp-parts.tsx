import { useQueries } from '@tanstack/react-query';
import { ArrowUpRight, CircleAlert, Clock, KeyRound, RefreshCw, Wrench } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { SECTIONS } from '../data/resources';
import type { App } from '../lib/access-apps';
import { rulesOf, saysPolicy, saysState, stateOf, type Policy } from '../lib/access-rules';
import { useAccount } from '../lib/account';
import { bridge, call, enc, get, useAction, useApi } from '../lib/api';
import { num } from '../lib/format';
import { appOfPortal, appOfServer, CALL_DAYS, dayName, lastDays, onDays, portalApp, replaceable, serverApp, troubleOf, zoneText, type CallAnswer, type McpPortal, type McpServer } from '../lib/mcp';
import { pct, share } from '../lib/ranges';
import type { Row } from '../lib/resource';
import { go } from '../lib/route';
import { Figures } from '../ui/figures';
import { ask, Async, Button, Card, Empty, Segmented } from '../ui/kit';
import { useResource } from '../ui/resource';
import { toast } from '../ui/toast';
import { Trend } from '../ui/trend';
import { APPS_NEED, LISTS, PolicyLine, useRuleNames, WhoGetsIn } from './access-parts';
import './access.css';
import './trust.css';
import './mcp.css';

export const NEEDS = 'MCP Portals';
export const [PORTALS, SERVERS] = SECTIONS.mcp;
export const DASHBOARD = 'https://one.dash.cloudflare.com/?to=/:account/access/ai-controls/mcp-server-portal';
/** For a window whose item was changed elsewhere. */
export const OPEN_AGAIN = 'Close this window and open it again, so that the other change is not lost.';
export const basePath = (account: string) => `/accounts/${account}/access/ai-controls/mcp`;

export const usePortals = () => { const { query, ...list } = useResource(PORTALS); return { ...list, query, rows: query.data?.rows as McpPortal[] | undefined }; };
export const useServers = () => { const { query, ...list } = useResource(SERVERS); return { ...list, query, rows: query.data?.rows as McpServer[] | undefined }; };

export function usePortal(id: string) {
  const account = useAccount(), path = `${basePath(account.id)}/portals/${enc(id)}`, key = ['mcp-portal', account.id, id], load = () => get<McpPortal>(path), list = usePortals();
  return { path, key, load, refresh: [key, list.key], query: useApi(key, load) };
}
export function useServer(id: string) {
  const account = useAccount(), path = `${basePath(account.id)}/servers/${enc(id)}`, key = ['mcp-server', account.id, id], load = () => get<McpServer>(path), list = useServers();
  // A portal shows the tools of its servers, so it is loaded again too.
  return { path, key, load, refresh: [key, list.key, ['mcp-portal', account.id], usePortals().key], query: useApi(key, load) };
}

/** Reads the tools of a server again. Cloudflare answers with 200 also if that failed, and says so in the answer. */
export function useSync(server: Pick<McpServer, 'id' | 'name'>) {
  const { path, refresh } = useServer(server.id);
  return useAction(async () => {
    const { result } = await call<Pick<McpServer, 'status' | 'error' | 'error_details'>>({ method: 'POST', path: `${path}/sync` }), trouble = result && result.status !== 'waiting' && troubleOf(result);
    if (trouble) throw new Error(`${server.name}: ${trouble.title}.${trouble.said ? ` ${trouble.said}` : ''}`);
    toast.ok(result?.status === 'waiting' ? `Cloudflare is still waiting for ${server.name}` : `Tools of ${server.name} read again`);
  }, { refresh, needs: NEEDS });
}

export const OpenDashboard = ({ children = 'Open in Cloudflare' }: { children?: ReactNode }) => <Button onClick={() => bridge.openExternal(DASHBOARD)}><ArrowUpRight size={14} /> {children}</Button>;

export function TroubleBox({ server }: { server: McpServer }) {
  const trouble = troubleOf(server), sync = useSync(server);
  if (!trouble) return null;
  const { title, text, said, help } = trouble, waits = server.status === 'waiting';
  return (
    <div className={waits ? 'note-box' : 'trust-warn bad'}>
      {waits ? <Clock size={16} /> : <CircleAlert size={16} />}
      <div className="grow stack tight"><div><b>{title}</b><div>{text}</div>{said && <div className="small break">The answer was: {said}</div>}</div>
        <div className="row wrap">{(help === 'sign-in' || (help === 'credentials' && !replaceable(server))) && <OpenDashboard>Sign in at Cloudflare</OpenDashboard>}{help === 'credentials' && replaceable(server) && <Button onClick={() => go('mcp', 'servers', server.id, 'settings')}><KeyRound size={14} /> Replace credentials</Button>}<Button busy={sync.isPending} onClick={() => sync.mutate()}>{!sync.isPending && <RefreshCw size={14} />} Read tools now</Button></div>
      </div>
    </div>
  );
}

/* ---------- Tool calls ---------- */

export type Scope = { portal: string } | { server: string } | null;
const pathOf = (account: string, scope: Scope) => `${basePath(account)}/analytics${!scope ? '' : 'portal' in scope ? `/portals/${enc(scope.portal)}` : `/servers/${enc(scope.server)}`}/tool-calls/timeseries`;
const west = () => new Date().getTimezoneOffset();

const callsOf = (account: string, scope: Scope, status: string, days: number) => get<CallAnswer>(pathOf(account, scope), { granularity: 'daily', days, tz: zoneText(west()), response_status: status });
const countOf = (account: string, scope: Scope, days: number) => ({ queryKey: ['mcp-calls', account, scope, days, 'all'], queryFn: async () => (await callsOf(account, scope, 'all', days)).total });
/** All calls of the last days, as one number. */
export function useCallCount(scope: Scope, days = 30, enabled = true) {
  const { queryKey, queryFn } = countOf(useAccount().id, scope, days);
  return useApi(queryKey, queryFn, { enabled });
}
/** The same for several of them. */
export function useCallCounts(scopes: Scope[], days: number): (number | undefined)[] {
  const account = useAccount();
  return useQueries({ queries: scopes.map((s) => countOf(account.id, s, days)) }).map((q) => q.data);
}
const useCalls = (scope: Scope, days: number) => {
  const account = useAccount();
  return useApi(['mcp-calls', account.id, scope, days], async () => {
    const names = lastDays(days, west()), [success, cached, error] = await Promise.all(['success', 'cached', 'error'].map((s) => callsOf(account.id, scope, s, days)));
    return { names, success: onDays(success, names), cached: onDays(cached, names), error: onDays(error, names), totals: { success: success.total, cached: cached.total, error: error.total } };
  }, { keep: true });
};

/** How often tools were called, on each day. */
export function Calls({ scope, days, wide = true, title = 'Tool calls', actions }: { scope: Scope; days: number; wide?: boolean; title?: string; actions?: ReactNode }) {
  const query = useCalls(scope, days);
  return (
    <Figures query={query} what="how often tools were called" needs={NEEDS}>
      {({ names, success, cached, error, totals }) => {
        const all = totals.success + totals.cached + totals.error;
        return (
          <div className={query.isPlaceholderData ? 'stale' : ''}>
            <Trend
              wide={wide} title={title} actions={actions} icon={Wrench} value={num(all)} delta={totals.error ? `${pct(share(totals.error, all))} failed` : null} bars points={names.map(dayName)}
              note={all ? `${num(totals.error)} failed${totals.cached ? `, ${num(totals.cached)} answered from the cache` : ''}. Each bar is one day in your time zone` : 'Nobody called a tool in this time'}
              lines={[{ name: 'Successful', values: success, color: 'var(--series-1)' }, { name: 'From the cache', values: cached, color: 'var(--series-4)' }, { name: 'Failed', values: error, color: 'var(--series-2)' }].filter((l) => l.name !== 'From the cache' || totals.cached > 0)}
            />
          </div>
        );
      }}
    </Figures>
  );
}
let chosenDays = '30';
export const useDays = () => { const [days, setDays] = useState(chosenDays); return [Number(days), <Segmented key="days" label="Period" value={days} options={CALL_DAYS} onChange={(d) => { chosenDays = d; setDays(d); }} />] as const; };

/* ---------- Who may use it ---------- */

/** Policies to choose from. Access lets nobody in without one. */
export function PolicyPick({ chosen, onChange }: { chosen: string[]; onChange: (ids: string[]) => void }) {
  const { query } = useResource(LISTS.policies), rows = (query.data?.rows ?? []) as Policy[], names = useRuleNames(rulesOf(rows));
  return (
    <Async query={query} rows={2} bare needs={APPS_NEED}>
      {() => !rows.length ? <p className="muted small">You have no policy yet. <button type="button" className="link go" onClick={() => go('access', 'policies')}>Make one in Access</button></p> : (
        <div className="ac-choose">{rows.map((p) => { const on = chosen.includes(p.id!); return <PolicyLine key={p.id} policy={p} names={names}><Button kind={on ? 'primary' : undefined} aria-pressed={on} aria-label={`${on ? 'Do not use' : 'Use'} ${p.name}`} onClick={() => onChange(on ? chosen.filter((id) => id !== p.id) : [...chosen, p.id!])}>{on ? 'Chosen' : 'Use'}</Button></PolicyLine>; })}</div>
      )}
    </Async>
  );
}

export type Item = { kind: 'portal'; item: McpPortal } | { kind: 'server'; item: McpServer };
export const appOf = (apps: App[], { kind, item }: Item) => (kind === 'portal' ? appOfPortal(apps, item) : appOfServer(apps, item.id));
export const useApps = () => { const { query, ...list } = useResource(LISTS.apps); return { ...list, query, rows: query.data?.rows as App[] | undefined }; };

/** Makes the application that Access needs to let people in. If one was made meanwhile, that one stays. */
export function useAllow(of: Item) {
  const account = useAccount(), apps = useApps();
  return useAction(async (policies: string[]) => {
    if (appOf((await apps.reload()).rows as App[], of)) throw new Error('Access already has an application for this. It is shown now, so change who can use it there.');
    await call({ method: 'POST', path: `/accounts/${account.id}/access/apps`, body: of.kind === 'portal' ? portalApp(of.item, policies) : serverApp(of.item, policies) });
  }, { success: 'People can use it now', refresh: [apps.key], needs: APPS_NEED });
}

/** Says who gets in, and asks first if that is more than a few chosen people. */
export async function sureWho(name: string, policies: Policy[], names: Parameters<typeof stateOf>[1]) {
  const state = stateOf(policies, names);
  return state === 'limited' || ask({ title: `Let people use ${name}?`, body: <div className="stack tight"><p>{saysState(policies, names)[2]}</p>{policies.map((p) => <p key={p.id}>{saysPolicy(p, names)}</p>)}</div>, action: 'Let them in' });
}

export function WhoMay(of: Item) {
  const { query, rows } = useApps(), all = (useResource(LISTS.policies).query.data?.rows ?? []) as Policy[], [chosen, setChosen] = useState<string[]>([]), allow = useAllow(of);
  const app = rows && appOf(rows, of), names = useRuleNames(rulesOf([...(app?.policies ?? []), ...all])), { name } = of.item;
  const submit = async () => { if (await sureWho(name, all.filter((p) => chosen.includes(p.id!)), names)) allow.mutate(chosen); };
  return (
    <div className="stack">
      <Card title="Who may use it" actions={app && <Button onClick={() => go('access', 'apps', app.id, 'policies')}>Change who can</Button>}>
        <Async query={query} rows={3} needs={APPS_NEED}>
          {() => app ? <div className="card-body"><WhoGetsIn policies={app.policies ?? []} names={names} /></div> : (
            <>
              <Empty title="Nobody may use it yet">{of.kind === 'portal' ? 'Access does not know this portal, so everybody is sent away. Choose a policy that says who gets in.' : 'People see a server in a portal only if a policy lets them. Choose one that says who.'}</Empty>
              <div className="mcp-pick"><PolicyPick chosen={chosen} onChange={setChosen} /></div>
              <div className="mcp-foot"><Button kind="primary" disabled={!chosen.length} busy={allow.isPending} onClick={submit}>Let them in</Button></div>
            </>
          )}
        </Async>
      </Card>
      <p className="small muted">{of.kind === 'portal' ? 'Each server in the portal has its own list of people. Somebody needs both: the portal and the server.' : 'This counts for portals. Whoever knows the address of the server can still go there directly, unless the server asks for a sign-in itself.'}</p>
    </div>
  );
}

/** What is left behind when a portal or server is deleted. */
export async function forgetApp(account: string, reload: () => Promise<{ rows: Row[] }>, of: Item): Promise<void> {
  const app = appOf((await reload()).rows as App[], of);
  // One that protects something else as well has to stay.
  if (app && (app.destinations?.length ?? 0) < 2) await call({ method: 'DELETE', path: `/accounts/${account}/access/apps/${enc(app.id)}` });
}
