import { ExternalLink, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useAccount, useZones } from '../lib/account';
import { bridge, call, enc, get, useAction, useApi, type CfError } from '../lib/api';
import { zoneFor } from '../lib/tunnel';
import type { WorkerScript, Zone } from '../lib/types';
import { routeHost, routeProblem, routeReach } from '../lib/worker-settings';
import { ask, Async, Button, Card, Dialog, Empty, ErrorBox, Field, FormError, IconButton, Switch } from '../ui/kit';
import { WorkerSignIn } from './sign-in';

const NEEDS = 'Workers Scripts';
const ROUTES = 'Workers Routes';

/** The account's name on workers.dev. Null if none was chosen yet. */
export const useSubdomain = () => {
  const account = useAccount();
  return useApi(['workers-subdomain', account.id], () =>
    get<{ subdomain: string }>(`/accounts/${account.id}/workers/subdomain`).then(
      (r) => r.subdomain || null,
      (e: CfError) => {
        if (e.status === 404 || e.errors.some((x) => x.code === 10007)) return null;
        throw e;
      },
    ),
  );
};

export function useAddress(name: string) {
  const account = useAccount();
  const state = useApi(['worker-subdomain', account.id, name], () => get<{ enabled: boolean; previews_enabled: boolean }>(`/accounts/${account.id}/workers/scripts/${enc(name)}/subdomain`));
  const subdomain = useSubdomain();
  return { state, host: subdomain.data ? `${name}.${subdomain.data}.workers.dev` : undefined };
}

export const open = (host: string) => bridge.openExternal(`https://${host}`);

interface WorkerDomain {
  id: string;
  hostname: string;
  zone_name?: string;
}

type Listed = ReturnType<typeof useApi<WorkerScript[]>>;
/** Stands for a card that needs what the list of Workers says, as long as this Worker is not in it. */
export const NotListed = ({ title, list }: { title: string; list: Listed }) => <Card title={title}><Async query={list} rows={5} needs={NEEDS}>{() => <Empty title="This Worker was not found">It is not in the list of Workers. Maybe it was deleted.</Empty>}</Async></Card>;

/** Who can reach a Worker, and where. */
export function WorkerDomains({ path, name, script, list }: { path: string; name: string; script?: WorkerScript; list: Listed }) {
  const account = useAccount();
  const base = `/accounts/${account.id}/workers`, key = ['worker-domains', account.id, name];
  const { state: sub, host } = useAddress(name);
  const domains = useApi(key, () => get<WorkerDomain[]>(`${base}/domains`, { service: name }));
  const [adding, setAdding] = useState(false);
  const toggle = useAction(async (next: { enabled?: boolean; previews_enabled?: boolean }) => {
    // Both are sent every time, so the one that stays has to be the current one.
    const now = await get<{ enabled: boolean; previews_enabled: boolean }>(`${path}/subdomain`);
    await call({ method: 'POST', path: `${path}/subdomain`, body: { enabled: now.enabled, previews_enabled: now.previews_enabled, ...next } });
  }, { success: 'Address updated', refresh: [['worker-subdomain', account.id, name]], needs: NEEDS });
  const detach = useAction((d: WorkerDomain) => call({ method: 'DELETE', path: `${base}/domains/${enc(d.id)}` }), { success: 'Domain removed', refresh: [key], needs: NEEDS });
  const hosts = [...(domains.data ?? []).map((d) => d.hostname), ...(host && sub.data?.enabled ? [host] : []), ...(script?.routes ?? []).map((r) => r.pattern)];

  return (
    <div className="stack">
      <Card title="Domains" actions={<Button onClick={() => setAdding(true)}><Plus size={14} /> Add custom domain</Button>}>
        {domains.error && <ErrorBox error={domains.error} retry={() => domains.refetch()} needs={NEEDS} />}
        {domains.data?.map((d) => (
          <div key={d.id} className="setting">
            <div className="grow"><button className="link break" onClick={() => open(d.hostname)}>{d.hostname} <ExternalLink size={12} /></button><p>Custom domain</p></div>
            <IconButton label={`Remove ${d.hostname}`} danger disabled={detach.isPending} onClick={async () => {
              if (await ask({ title: `Remove ${d.hostname}?`, body: `${d.hostname} stops answering at once. The Worker stays, and so does the certificate that Cloudflare made for this domain.`, action: 'Remove domain' })) detach.mutate(d);
            }}><Trash2 size={14} /></IconButton>
          </div>
        ))}
        <div className="setting">
          <div className="grow">
            <h3>workers.dev</h3>
            {host ? (sub.data?.enabled ? <button className="link go small break" onClick={() => open(host)}>{host} <ExternalLink size={11} /></button> : <p className="break">{host}</p>) : <p>Public address on Cloudflare’s shared domain</p>}
            {sub.error && <p className="wk-bad">{sub.error.message}</p>}
          </div>
          <Switch label="workers.dev address" checked={sub.data?.enabled ?? false} disabled={!sub.data || toggle.isPending} onChange={async (enabled) => {
            if (await ask(enabled
              ? { title: 'Turn on this address?', body: `Everyone on the internet can open ${host ?? 'the workers.dev address'}. It runs the same code with the same data as your own domains, but rules of your domains, such as firewall rules, do not protect it.`, action: 'Make public', safe: true }
              : { title: 'Turn off this address?', body: `${host ?? 'The workers.dev address'} stops answering at once. Custom domains and routes keep working.${script?.last_deployed_from === 'wrangler' ? ' The next deploy with Wrangler can turn it on again, unless the project says workers_dev = false.' : ''}`, action: 'Turn off address' })) toggle.mutate({ enabled });
          }} />
        </div>
        <div className="setting">
          <div className="grow"><h3>Preview addresses</h3><p>Every version gets its own public address, for testing before it goes live. Workers with Durable Objects have none</p></div>
          <Switch label="Preview addresses" checked={sub.data?.previews_enabled ?? false} disabled={!sub.data || toggle.isPending} onChange={async (previews_enabled) => {
            if (await ask(previews_enabled
              ? { title: 'Turn on preview addresses?', body: 'Everyone who has the address of a version can open it, also of versions that are not live. A version works with the live data and secrets of this Worker, so what somebody changes there is changed for all. A sign-in for previews, further down on this page, limits who gets in.', action: 'Make public', safe: true }
              : { title: 'Turn off preview addresses?', body: 'All addresses of single versions stop answering at once.', action: 'Turn off previews' })) toggle.mutate({ previews_enabled });
          }} />
        </div>
      </Card>
      {script ? <Routes name={name} script={script} /> : <NotListed title="Routes" list={list} />}
      {script && <WorkerSignIn name={name} tag={script.tag} hosts={hosts} />}
      {adding && <DomainDialog name={name} refresh={key} onClose={() => setAdding(false)} />}
    </div>
  );
}

/* ---------- Routes ---------- */

interface Route {
  id: string;
  pattern: string;
  script?: string | null;
}

function Routes({ name, script }: { name: string; script: WorkerScript }) {
  const account = useAccount();
  const zones = useZones();
  const [dialog, setDialog] = useState<{ route?: Route; zone?: Zone } | null>(null);
  const routes = [...(script.routes ?? [])].sort((a, b) => routeHost(a.pattern).localeCompare(routeHost(b.pattern)) || a.pattern.localeCompare(b.pattern));
  // The list of Workers has the routes, but not the domains that they belong to.
  const zoneOf = (r: Route) => zoneFor(routeHost(r.pattern), zones.data ?? []);
  const remove = useAction(({ route, zone }: { route: Route; zone: Zone }) => call({ method: 'DELETE', path: `/zones/${zone.id}/workers/routes/${enc(route.id)}` }), { success: 'Route deleted', refresh: [['workers', account.id], ['routes']], needs: ROUTES });
  const add = <Button onClick={() => setDialog({})}><Plus size={14} /> Add route</Button>;
  return (
    <Card title={<><h2>Routes</h2>{routes.length > 0 && <span className="count">{routes.length}</span>}</>} actions={add}>
      {!routes.length ? <Empty title="No routes">A route runs this Worker for some addresses of a domain, in front of the server that answers there now. If the Worker answers alone, a custom domain is simpler.</Empty> : routes.map((r) => {
        const zone = zoneOf(r);
        return (
          <div key={r.id} className="setting">
            <div className="grow"><span className="mono break">{r.pattern}</span><p className="break">{routeReach(r.pattern)}</p></div>
            {zone ? (
              <span className="row" style={{ gap: 2, flex: 'none' }}>
                <IconButton label={`Edit route ${r.pattern}`} onClick={() => setDialog({ route: r, zone })}><Pencil size={14} /></IconButton>
                <IconButton label={`Delete route ${r.pattern}`} danger disabled={remove.isPending} onClick={async () => {
                  if (await ask({ title: 'Delete this route?', body: <><span className="mono break">{r.pattern}</span><br />{name} no longer runs for these addresses, at once. Your own server answers them again. If there is none, visitors see an error.</>, action: 'Delete route' })) remove.mutate({ route: r, zone });
                }}><Trash2 size={14} /></IconButton>
              </span>
            ) : zones.data && <span className="small muted">Its domain is not in this list of domains</span>}
          </div>
        );
      })}
      {zones.error && routes.length > 0 && <div className="table-foot"><span>Routes can only be changed when the domains are loaded. {zones.error.message}</span></div>}
      {dialog && <RouteDialog name={name} {...dialog} onClose={() => setDialog(null)} />}
    </Card>
  );
}

/** The domain comes first, because a route belongs to it. Nothing is chosen beforehand, because a route can take over a whole live site. */
function RouteDialog({ name, route, zone: own, onClose }: { name: string; route?: Route; zone?: Zone; onClose: () => void }) {
  const account = useAccount();
  const zones = useZones();
  const active = zones.data?.filter((z) => z.status === 'active') ?? [];
  const [zoneId, setZoneId] = useState(own?.id ?? '');
  const zone = own ?? active.find((z) => z.id === zoneId);
  const [pattern, setPattern] = useState(route?.pattern ?? '');
  const path = `/zones/${zone?.id}/workers/routes`;
  const others = useApi(['routes', zone?.id], () => get<Route[]>(path), { enabled: !!zone });
  const problem = zone ? routeProblem(pattern, zone.name) : '';
  const clean = pattern.trim();
  const taken = others.data?.find((r) => r.id !== route?.id && r.pattern === clean);
  const save = useAction(async () => {
    const now = await get<Route[]>(path);
    const clash = now.find((r) => r.id !== route?.id && r.pattern === clean);
    if (clash) throw new Error(`There is a route with this address already. It runs ${clash.script || 'no Worker'}.`);
    const body = { pattern: clean, script: name };
    if (!route) return call({ method: 'POST', path, body });
    const old = now.find((r) => r.id === route.id);
    if (!old) throw new Error('This route is no longer in the list. It may have been deleted elsewhere.');
    if (old.pattern !== route.pattern || (old.script && old.script !== name)) throw new Error('This route was changed elsewhere after you opened it, so nothing was saved. Close this window to see the new one.');
    return call({ method: 'PUT', path: `${path}/${enc(route.id)}`, body });
  }, { success: route ? 'Route saved' : 'Route added', refresh: [['workers', account.id], ['routes', zone?.id ?? '']], needs: ROUTES, inline: true, onDone: onClose });
  const near = (others.data ?? []).filter((r) => r.id !== route?.id && routeHost(r.pattern) === routeHost(pattern)).slice(0, 4);
  const ok = problem === null && !taken && clean !== route?.pattern;
  return (
    <Dialog title={route ? 'Edit route' : 'Add route'} stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={() => ok && save.mutate()} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending} disabled={!ok}>{route ? 'Save route' : 'Add route'}</Button></>}>
      {!own && zones.data && !active.length ? <p className="muted">This account has no active domain yet. Add one under Domains first.</p> : !own && zones.error ? <ErrorBox error={zones.error} bare needs="Zone" /> : (
        <>
          {!route && <Field label="Domain"><select value={zone?.id ?? ''} disabled={!active.length} onChange={(e) => setZoneId(e.target.value)}>{!zone && <option value="">Choose a domain</option>}{active.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}</select></Field>}
          <Field label="Address" hint={problem ? <span className="wk-bad">{problem}</span> : taken ? <span className="wk-bad">This route exists already and runs {taken.script || 'no Worker'}.</span> : '* stands for any text. It can start the hostname and end the address.'}>
            <input className="mono" value={pattern} placeholder={zone && `${zone.name}/*`} disabled={!zone} spellCheck={false} onChange={(e) => setPattern(e.target.value)} />
          </Field>
          {ok && <div className="inset"><b className="break">{routeReach(pattern)}</b><p className="small muted">As soon as you save, {name} answers {route ? 'these addresses instead of the earlier ones' : 'instead of your server'}. A hostname without a proxied DNS record is not reached at all.</p></div>}
          {near.length > 0 && <p className="small muted break">Other routes of this hostname: {near.map((r) => `${r.pattern} runs ${r.script || 'no Worker'}`).join(', ')}. The most exact one counts.</p>}
        </>
      )}
      <FormError error={save.error} attempt={save.submittedAt} />
    </Dialog>
  );
}

function DomainDialog({ name, refresh, onClose }: { name: string; refresh: string[]; onClose: () => void }) {
  const account = useAccount();
  const zones = useZones();
  const active = zones.data?.filter((z) => z.status === 'active') ?? [];
  const [zoneId, setZoneId] = useState('');
  const [label, setLabel] = useState('');
  // Nothing is chosen beforehand: without a subdomain, the whole live site goes to the Worker.
  const zone = active.find((z) => z.id === zoneId);
  const hostname = zone && (label ? `${label}.${zone.name}` : zone.name);
  const ok = !!zone && (!label || /^([a-z0-9]([a-z0-9-]*[a-z0-9])?)(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/.test(label));
  const add = useAction(() => call({ method: 'PUT', path: `/accounts/${account.id}/workers/domains`, body: { hostname, service: name, zone_id: zone!.id, zone_name: zone!.name, enabled: true, previews_enabled: false } }), { success: `${hostname} added`, refresh: [refresh], needs: NEEDS, inline: true, onDone: onClose });
  return (
    <Dialog title="Add custom domain" stay={add.isPending} onClose={() => { if (!add.isPending) onClose(); }} onSubmit={() => ok && add.mutate()} footer={<><Button disabled={add.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={add.isPending} disabled={!ok}>Add domain</Button></>}>
      {zones.data && !active.length ? <p className="muted">This account has no active domain yet. Add one under Domains first.</p> : zones.error ? <ErrorBox error={zones.error} bare needs="Zone" /> : (
        <>
          <div className="cols">
            <Field label="Subdomain" hint="Leave empty for the domain itself"><input className="mono" value={label} placeholder="api" spellCheck={false} onChange={(e) => setLabel(e.target.value.trim().toLowerCase())} /></Field>
            <Field label="Domain"><select value={zone?.id ?? ''} disabled={!active.length} onChange={(e) => setZoneId(e.target.value)}>{!zone && <option value="">Choose a domain</option>}{active.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}</select></Field>
          </div>
          {hostname && <p className="muted small">All traffic to <b className="break">{hostname}</b> goes to this Worker. Cloudflare creates the DNS record and the certificate, and refuses if the name is already in use.</p>}
        </>
      )}
      <FormError error={add.error} attempt={add.submittedAt} />
    </Dialog>
  );
}
