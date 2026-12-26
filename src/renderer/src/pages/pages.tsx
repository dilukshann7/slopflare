import { useQueryClient } from '@tanstack/react-query';
import { ExternalLink, FileText, GitBranch, Globe, Pencil, Plus, RefreshCw, Rocket, RotateCcw, Trash2, Undo2, Upload } from 'lucide-react';
import { useState } from 'react';
import { useAccount, useZones } from '../lib/account';
import { bridge, call, copy, enc, explain, get, getAll, useAction, useApi } from '../lib/api';
import { PAGES_MORE, canEdit } from '../lib/bindings';
import { ago, dash, dateTime, num } from '../lib/format';
import { leave } from '../lib/leave';
import { skipReason } from '../lib/pages-settings';
import { usePins } from '../lib/pins';
import { go } from '../lib/route';
import { buildPatch, deploymentState, parseEnv, validVarName, varsPatch, zoneOf, type EnvVar, type PagesBuild, type PagesDetail, type PagesEnv } from '../lib/storage';
import type { PagesDeployment, PagesProject } from '../lib/types';
import { bindingLabel, changedElsewhere, lostBindings, PAGES_KINDS, pagesBindingPatch, pagesBindings, type Binding } from '../lib/worker';
import { useWanted } from '../lib/wanted';
import { ask, Async, Badge, Button, Card, CopyButton, Dialog, Empty, Field, IconButton, Page, SearchBox, Segmented, Switch, Tabs } from '../ui/kit';
import { RowPin } from '../ui/pin';
import { toast } from '../ui/toast';
import { DeleteOld } from './pages-cleanup';
import { DeploymentDetails } from './pages-details';
import { PagesFunctions } from './pages-functions';
import { BranchCard, PagesRuntime, VisitorFigures } from './pages-settings';
import { PreviewSignIn } from './sign-in';
import './storage.css';
import { SiteUploads, UploadSite, useSending } from './uploads';
import { LogText, useEnded } from './worker-builds';
import { BindingDialog, Target } from './workers';

type Tab = 'deployments' | 'functions' | 'domains' | 'variables' | 'settings';
const TABS: [Tab, string][] = [['deployments', 'Deployments'], ['functions', 'Functions'], ['domains', 'Custom domains'], ['variables', 'Variables and bindings'], ['settings', 'Settings']];
const NEEDS = 'Cloudflare Pages';
/** The list that a pin can point into. */
const DEPLOYMENTS = 'pages-deployments';
/** Opens a project and asks for the folder with its site. */
const UPLOAD = 'upload';
/** Projects are connected to Git only there. */
const Dashboard = ({ children }: { children: string }) => <button type="button" className="link go" onClick={() => bridge.openExternal('https://dash.cloudflare.com/?to=/:account/workers-and-pages')}>{children}</button>;
const running = (d: PagesDeployment) => ['queued', 'building'].includes(deploymentState(d));
const subject = (d: PagesDeployment) => d.deployment_trigger?.metadata?.commit_message?.split('\n')[0] || 'Direct upload';

export function PagesProjects({ name, tab }: { name?: string; tab?: string }) {
  const at = TABS.find(([id]) => id === tab);
  return name ? <Project name={name} tab={at?.[0] ?? 'deployments'} part={at?.[1]} upload={tab === UPLOAD} /> : <List />;
}

/* ---------- Projects ---------- */

function List() {
  const account = useAccount();
  const path = `/accounts/${account.id}/pages/projects`;
  const query = useApi(['pages', account.id], () => getAll<PagesProject>(path, {}, 10));
  const [text, setText] = useState('');
  const [form, setForm] = useState<{ name: string; branch: string } | null>(null);
  const create = useAction((body: { name: string; production_branch: string }) => call({ method: 'POST', path, body }), { success: 'Project created', refresh: [['pages', account.id]], needs: NEEDS, onDone: (body) => leave(['pages'], 'pages', body.name, UPLOAD) });
  const words = text.trim().toLowerCase();
  const shown = query.data?.filter((p) => p.name.includes(words) || p.domains?.some((d) => d.includes(words))) ?? [];
  const add = <Button kind="primary" onClick={() => setForm({ name: '', branch: 'main' })}><Plus size={15} /> Create project</Button>;
  return (
    <Page title="Pages" actions={add}>
      {((query.data?.length ?? 0) > 9 || text) && <div className="s-filter"><SearchBox value={text} onChange={setText} placeholder="Filter projects" /></div>}
      <Async query={query} bare needs={NEEDS}>
        {(list) => !list.length ? <Card><Empty title="No Pages projects yet" action={add}>Pages hosts websites. Create a project here and upload the folder with your site, or connect a repository <Dashboard>in the Cloudflare dashboard</Dashboard>.</Empty></Card> : !shown.length ? <Card><Empty title={`No project is named like “${text}”`} /></Card> : (
          <div className="grid">
            {shown.map((p) => (
              <button key={p.id} className="card zone-card pick" onClick={() => go('pages', p.name)}>
                <div className="row between"><span className="name truncate">{p.name}</span>{p.latest_deployment && <Badge status={deploymentState(p.latest_deployment)} />}</div>
                <span className="mono muted truncate">{p.domains?.find((d) => !d.endsWith('.pages.dev')) ?? p.subdomain}</span>
                <span className="small muted truncate">{p.latest_deployment ? `${ago(p.latest_deployment.created_on)}: ${subject(p.latest_deployment)}` : 'Never deployed'}</span>
              </button>
            ))}
          </div>
        )}
      </Async>
      {form && (
        <Dialog title="Create project" stay={create.isPending} onClose={() => { if (!create.isPending) setForm(null); }} onSubmit={() => create.mutate({ name: form.name, production_branch: form.branch.trim() })} footer={<><Button disabled={create.isPending} onClick={() => setForm(null)}>Cancel</Button><Button type="submit" kind="primary" busy={create.isPending} disabled={!/^[a-z0-9]([a-z0-9-]{0,56}[a-z0-9])?$/.test(form.name) || !form.branch.trim()}>Create project</Button></>}>
          <p className="muted">This makes an empty project. Next, you choose the folder with your site. To build from a Git repository instead, create the project <Dashboard>in the Cloudflare dashboard</Dashboard>, because it cannot be connected later.</p>
          <Field label="Name" hint={`Lowercase letters, numbers and hyphens. The site gets the address ${form.name || 'name'}.pages.dev, if it is free.`}><input className="mono" value={form.name} spellCheck={false} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          <Field label="Production branch" hint="Uploads for this branch become the live site. Others become previews."><input className="mono" value={form.branch} spellCheck={false} onChange={(e) => setForm({ ...form, branch: e.target.value })} /></Field>
        </Dialog>
      )}
    </Page>
  );
}

/* ---------- One project ---------- */

interface Open {
  path: string;
  name: string;
  /** Everything that changes when the project does. */
  refresh: string[][];
}

function Project({ name, tab, part, upload }: { name: string; tab: Tab; part?: string; upload: boolean }) {
  const account = useAccount();
  const path = `/accounts/${account.id}/pages/projects/${enc(name)}`;
  const project = useApi(['pages-project', path], () => get<PagesDetail>(path));
  const open: Open = { path, name, refresh: [['pages-project', path], ['pages', account.id]] };
  const p = project.data;
  const live = p?.canonical_deployment;
  const repo = p?.source?.config;
  return (
    <Page
      title={name}
      back={{ label: 'Pages', onClick: () => go('pages') }}
      part={part}
      sub={p && (
        <div className="row wrap">
          <span className="stat-pill"><Globe size={13} /> {live ? <>Deployed <b>{ago(live.created_on)}</b></> : <b>Not live yet</b>}</span>
          {p.production_branch && <span className="stat-pill"><GitBranch size={13} /> <b>{p.production_branch}</b></span>}
          <span className="break">{repo?.repo_name ? `${repo.owner}/${repo.repo_name}` : 'Direct upload'}</span>
        </div>
      )}
      actions={p?.subdomain && live && <Button kind="primary" onClick={() => bridge.openExternal(`https://${p.subdomain}`)}>Open site <ExternalLink size={13} /></Button>}
    >
      <Tabs value={tab} onChange={(t) => go('pages', name, t)} tabs={TABS} />
      <SiteUploads project={name} live={p} />
      {tab === 'deployments' ? <Deployments open={open} project={p} upload={upload} />
        : tab === 'domains' ? <ProjectDomains open={open} target={p?.subdomain ?? `${name}.pages.dev`} />
        : <Async query={project} bare needs={NEEDS}>{(data) => (tab === 'functions' ? <PagesFunctions path={path} project={data} /> : tab === 'variables' ? <Variables open={open} project={data} /> : <Settings key={JSON.stringify([data.build_config, !data.source && data.production_branch])} open={open} project={data} />)}</Async>}
    </Page>
  );
}

/* ---------- Deployments ---------- */

function Deployments({ open: { path, name, refresh }, project, upload }: { open: Open; project?: PagesDetail; upload: boolean }) {
  const client = useQueryClient();
  const key = ['pages-deployments', path];
  const [env, setEnv] = useState<'all' | PagesEnv>('all');
  const [count, setCount] = useState(1);
  const [clicked, setLogs] = useState<PagesDeployment | null>(null);
  const pins = usePins(useAccount().id);
  useWanted(DEPLOYMENTS, async (id) => setLogs(await get<PagesDeployment>(`${path}/deployments/${enc(id)}`)));
  const [branch, setBranch] = useState<string | null>(null);
  const [uploading, setUploading] = useState(upload);
  const query = useApi([...key, env, count], async () => {
    const pages = await Promise.all(Array.from({ length: count }, (_, i) => call<PagesDeployment[]>({ path: `${path}/deployments`, query: { page: i + 1, per_page: 25, env: env === 'all' ? undefined : env } })));
    return { items: pages.flatMap((p) => p.result ?? []), total: pages[0].resultInfo?.total_count ?? 0 };
  }, { keep: true });
  const busy = !!query.data?.items.some(running);
  // Keeps a running build up to date without polling the rest of the time.
  useApi([...key, 'poll'], async () => { await query.refetch(); return true; }, { enabled: busy, poll: 5000 });
  // A finished build can be the live one now.
  useEnded(busy, () => { for (const queryKey of refresh) void client.invalidateQueries({ queryKey }); });
  const logs = clicked && (query.data?.items.find((d) => d.id === clicked.id) ?? clicked);

  const live = project?.canonical_deployment?.id;
  const builds = !!project?.source;
  const options = { refresh: [key, ...refresh], needs: NEEDS };
  const start = useAction((b: string) => call({ method: 'POST', path: `${path}/deployments`, form: { branch: b } }), { success: 'Deployment started', ...options, onDone: () => setBranch(null) });
  const retry = useAction((d: PagesDeployment) => call({ method: 'POST', path: `${path}/deployments/${enc(d.id)}/retry` }), { success: 'Deployment restarted', ...options });
  const rollback = useAction((d: PagesDeployment) => call({ method: 'POST', path: `${path}/deployments/${enc(d.id)}/rollback` }), { success: 'Earlier deployment is live again', ...options });
  // Cloudflare asks for "force" when a preview is still reachable under the name of its branch.
  const remove = useAction((d: PagesDeployment) => call({ method: 'DELETE', path: `${path}/deployments/${enc(d.id)}`, query: d.environment !== 'production' && d.aliases?.length ? { force: true } : undefined }), { success: 'Deployment deleted', ...options });
  const sending = useSending(name);
  const add = <Button kind={project && !project.latest_deployment ? 'primary' : undefined} disabled={sending} onClick={() => setUploading(true)}><Upload size={14} /> Upload a site</Button>;
  return (
    <Card
      title={<Segmented label="Environment" value={env} onChange={(v) => { setEnv(v); setCount(1); }} options={[['all', 'All'], ['production', 'Production'], ['preview', 'Preview']]} />}
      actions={project && <>{!!query.data?.total && <DeleteOld path={path} refresh={refresh} />}{builds ? <Button onClick={() => setBranch(project.production_branch ?? '')}><Rocket size={14} /> Deploy now</Button> : add}</>}
    >
      <Async query={query} rows={6} needs={NEEDS}>
        {({ items, total }) => !items.length ? (
          <Empty title={env === 'all' ? 'No deployments yet' : `No ${env} deployments`}>{project && !builds && <>Upload the folder with your finished site, or send it from a terminal: <span className="s-command inset"><code>npx wrangler pages deploy ./dist --project-name={name}</code><CopyButton text={`npx wrangler pages deploy ./dist --project-name=${name}`} label="Copy command" /></span></>}</Empty>
        ) : (
          <>
            <div className="table-wrap"><table>
              <thead><tr><th>Status</th><th>Commit</th><th>Environment</th><th>Created</th><th><span className="sr">Actions</span></th></tr></thead>
              <tbody>
                {items.map((d) => {
                  const meta = d.deployment_trigger?.metadata;
                  const isLive = d.id === live, production = d.environment === 'production';
                  const which = [production ? 'production' : meta?.branch, dateTime(d.created_on)].filter(Boolean).join(', ');
                  return (
                    <tr key={d.id}>
                      <td><Badge status={deploymentState(d)} label={isLive ? 'Live' : undefined} /></td>
                      <td><div className="cell">{subject(d)}</div><div className="mono faint cell">{[meta?.branch, meta?.commit_hash?.slice(0, 7)].filter(Boolean).join(' at ')}</div>{d.is_skipped && <div className="cell faint small" title={skipReason(d)!}>{skipReason(d)}</div>}</td>
                      <td>{production ? <span className="tag">Production</span> : <span className="tag plain">Preview</span>}</td>
                      <td className="muted" title={dateTime(d.created_on)}>{ago(d.created_on)}</td>
                      <td className="end">
                        <RowPin pin={{ name: subject(d), to: ['pages', name], note: `Build log, ${[production ? 'production' : meta?.branch, meta?.commit_hash?.slice(0, 7)].filter(Boolean).join(', ')}`, row: { list: DEPLOYMENTS, id: d.id } }} pins={pins} />
                        <IconButton label={`Open this deployment: ${which}`} title="Open this deployment" onClick={() => bridge.openExternal(d.url)}><ExternalLink size={14} /></IconButton>
                        <IconButton label={`View build log: ${which}`} title="View build log" onClick={() => setLogs(d)}><FileText size={14} /></IconButton>
                        {builds && <IconButton label={`Run this deployment again: ${which}`} title="Run this deployment again" disabled={running(d)} onClick={async () => {
                          if (!production || (await ask({ title: 'Run this deployment again?', body: 'The same commit is built once more with the current settings. When it finishes, it replaces the live site.', action: 'Run again', safe: true }))) retry.mutate(d);
                        }}><RotateCcw size={14} /></IconButton>}
                        <IconButton label={`Roll back to this deployment: ${which}`} title="Roll back to this deployment" disabled={isLive || !production || deploymentState(d) !== 'success'} onClick={async () => {
                          if (await ask({ title: 'Roll back to this deployment?', body: `The version from ${dateTime(d.created_on)} replaces the live site.`, action: 'Roll back' })) rollback.mutate(d);
                        }}><Undo2 size={14} /></IconButton>
                        <IconButton label={`Delete deployment: ${which}`} title="Delete deployment" danger disabled={isLive} onClick={async () => {
                          if (await ask({ title: 'Delete this deployment?', body: <>{d.aliases?.length ? 'These addresses stop working' : 'Its address stops working'}. This cannot be undone.<div className="mono break" style={{ marginTop: 8 }}>{[d.url, ...(d.aliases ?? [])].map((u) => <div key={u}>{u}</div>)}</div></>, action: 'Delete deployment' })) remove.mutate(d);
                        }}><Trash2 size={14} /></IconButton>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table></div>
            {items.length < total && <div className="table-foot"><span>{num(items.length)} of {num(total)} deployments</span><Button onClick={() => setCount(count + 1)}>Show more</Button></div>}
          </>
        )}
      </Async>
      {builds && <p className="s-none small muted">This project is built from Git, so a folder cannot be uploaded to it. Create a new project for that.</p>}
      {project && !builds && uploading && <UploadSite project={project} refresh={() => { for (const queryKey of options.refresh) void client.invalidateQueries({ queryKey }); }} onClose={() => { setUploading(false); if (upload) go('pages', name, 'deployments'); }} />}
      {logs && <Logs path={path} deployment={logs} onClose={() => setLogs(null)} />}
      {branch !== null && (
        <Dialog title="Deploy now" stay={start.isPending} onClose={() => { if (!start.isPending) setBranch(null); }} onSubmit={() => start.mutate(branch.trim())} footer={<><Button disabled={start.isPending} onClick={() => setBranch(null)}>Cancel</Button><Button type="submit" kind="primary" busy={start.isPending} disabled={!branch.trim()}>Deploy</Button></>}>
          <Field label="Branch" hint={branch.trim() === project?.production_branch ? 'Builds the newest commit of this branch. When it finishes, it replaces the live site.' : 'Builds the newest commit of this branch as a preview.'}><input className="mono" value={branch} spellCheck={false} onChange={(e) => setBranch(e.target.value)} /></Field>
        </Dialog>
      )}
    </Card>
  );
}

function Logs({ path, deployment: d, onClose }: { path: string; deployment: PagesDeployment; onClose: () => void }) {
  const query = useApi(['pages-logs', d.id], () => get<{ data: { ts: string; line: string }[] }>(`${path}/deployments/${enc(d.id)}/history/logs`), { poll: running(d) ? 4000 : undefined });
  // The last lines arrive when the build is over.
  useEnded(running(d), () => void query.refetch());
  const text = query.data?.data.map((l) => l.line).join('\n') ?? '';
  return (
    <Dialog wide title="Build log" onClose={onClose} footer={<Button disabled={!text} onClick={() => copy(text, 'Log copied')}>Copy log</Button>}>
      <DeploymentDetails deployment={d} subject={subject(d)} />
      <Async query={query} rows={8} bare needs={NEEDS}>
        {() => text ? <LogText text={text} /> : running(d) ? <Empty title="No output yet">This page looks for new lines every few seconds.</Empty> : <Empty title="The log is empty">{d.is_skipped ? 'Nothing was built, so there is nothing to read.' : 'Direct uploads have no build step.'}</Empty>}
      </Async>
    </Dialog>
  );
}

/* ---------- Custom domains ---------- */

interface ProjectDomain {
  id: string;
  name: string;
  status: string;
  validation_data?: { status?: string; error_message?: string; method?: string; txt_name?: string; txt_value?: string };
  verification_data?: { status?: string; error_message?: string };
}
const DOMAIN_STATES: Record<string, string> = { initializing: 'Setting up', pending: 'Waiting for DNS' };

function ProjectDomains({ open: { path, refresh }, target }: { open: Open; target: string }) {
  const key = ['pages-domains', path];
  const zones = useZones();
  const query = useApi(key, () => getAll<ProjectDomain>(`${path}/domains`, {}, 25));
  const waiting = query.data?.some((d) => d.status in DOMAIN_STATES);
  useApi([...key, 'poll'], async () => { await query.refetch(); return true; }, { enabled: !!waiting, poll: 15_000 });
  const [form, setForm] = useState<{ domain: string; record: boolean } | null>(null);
  const zoneFor = (domain: string) => zones.data && zoneOf(domain, zones.data);
  const zone = form && zoneFor(form.domain);
  const options = { refresh: [key, ...refresh], needs: NEEDS };
  const client = useQueryClient();
  const addRecord = async (domain: string) => {
    const { id } = zoneFor(domain)!;
    await call({ method: 'POST', path: `/zones/${id}/dns_records`, body: { type: 'CNAME', name: domain, content: target, proxied: true, ttl: 1 } });
    for (const key of ['dns', 'dns-usage']) void client.invalidateQueries({ queryKey: [key, id] });
  };
  const record = useAction((domain: string) => addRecord(domain), { success: 'DNS record added', ...options, needs: 'DNS' });
  const add = useAction(async (domain: string) => {
    await call({ method: 'POST', path: `${path}/domains`, body: { name: domain } });
    setForm(null);
    // The domain itself was added, so a problem with its record is told separately.
    if (zone && form!.record) await addRecord(domain).catch((e) => toast.error(`The DNS record was not added. ${explain(e, 'DNS')}`));
  }, { success: 'Domain added', ...options });
  const retry = useAction((domain: string) => call({ method: 'PATCH', path: `${path}/domains/${enc(domain)}` }), { success: 'Checking the domain again', ...options });
  const remove = useAction((domain: string) => call({ method: 'DELETE', path: `${path}/domains/${enc(domain)}` }), { success: 'Domain removed', ...options });
  return (
    <Card title="Custom domains" actions={<Button onClick={() => setForm({ domain: '', record: true })}><Plus size={14} /> Add domain</Button>}>
      <Async query={query} needs={NEEDS}>
        {(list) => !list.length ? <Empty title="No custom domains">The site is only available on its pages.dev address.</Empty> : list.map((d) => {
          const { validation_data: check, verification_data: verify } = d;
          const problems = [...new Set([verify?.error_message, check?.error_message].filter(Boolean))];
          const done = d.status === 'active';
          return (
            <div className="setting" key={d.id}>
              <div className="grow">
                <button className="link break" onClick={() => bridge.openExternal(`https://${d.name}`)}>{d.name}</button>
                {problems.map((p) => <p key={p} className="break">{p}</p>)}
                {!done && <p className="break">It needs a CNAME record that points to <span className="mono">{target}</span>.</p>}
                {!done && check?.method === 'txt' && check.txt_name && <p className="break">For the certificate, add a TXT record named <span className="mono">{check.txt_name}</span> with the value <span className="mono">{check.txt_value}</span></p>}
              </div>
              <Badge status={d.status} label={DOMAIN_STATES[d.status]} />
              {!done && zoneFor(d.name) && <Button busy={record.isPending && record.variables === d.name} onClick={async () => { if (await ask({ title: 'Add a DNS record?', body: <>This adds a proxied CNAME record for <b>{d.name}</b> that points to <span className="mono">{target}</span>.</>, action: 'Add DNS record', safe: true })) record.mutate(d.name); }}>Add DNS record</Button>}
              {!done && <IconButton label={`Check ${d.name} again`} disabled={retry.isPending} onClick={() => retry.mutate(d.name)}><RefreshCw size={14} /></IconButton>}
              <IconButton label={`Remove ${d.name}`} danger onClick={async () => { if (await ask({ title: `Remove ${d.name}?`, body: 'The site stops answering on this domain. The DNS record stays.', action: 'Remove domain' })) remove.mutate(d.name); }}><Trash2 size={14} /></IconButton>
            </div>
          );
        })}
      </Async>
      {form && (
        <Dialog title="Add custom domain" stay={add.isPending} onClose={() => { if (!add.isPending) setForm(null); }} onSubmit={() => add.mutate(form.domain.trim().toLowerCase())} footer={<><Button disabled={add.isPending} onClick={() => setForm(null)}>Cancel</Button><Button type="submit" kind="primary" busy={add.isPending} disabled={!/^[^\s/]+\.[^\s/.]+$/.test(form.domain.trim())}>Add domain</Button></>}>
          <Field label="Domain" hint={zone ? `Part of ${zone.name}` : <>Also add a CNAME record that points to <span className="mono">{target}</span> where the domain's DNS is managed.</>}><input value={form.domain} placeholder="www.example.com" spellCheck={false} onChange={(e) => setForm({ ...form, domain: e.target.value })} /></Field>
          {zone && <label className="check"><input type="checkbox" checked={form.record} onChange={(e) => setForm({ ...form, record: e.target.checked })} /> Add the CNAME record to {zone.name} as well</label>}
        </Dialog>
      )}
    </Card>
  );
}

/* ---------- Variables and bindings ---------- */

const ENVS: [PagesEnv, string][] = [['production', 'Production'], ['preview', 'Preview']];

function Variables({ open: { path, name: projectName, refresh }, project }: { open: Open; project: PagesDetail }) {
  const account = useAccount();
  const [env, setEnv] = useState<PagesEnv>('production');
  const [form, setForm] = useState<{ name: string; type: EnvVar['type']; value: string; old?: EnvVar } | null>(null);
  const [file, setFile] = useState<{ text: string; type: EnvVar['type']; /** The variables when the window opened. */ seen: Record<string, EnvVar | null> } | null>(null);
  const [dialog, setDialog] = useState<{ old?: Binding } | null>(null);
  const config = project.deployment_configs?.[env];
  const vars = Object.entries(config?.env_vars ?? {}).filter((e): e is [string, EnvVar] => !!e[1]).sort(([a], [b]) => a.localeCompare(b));
  const bindings = pagesBindings(config);
  const taken = [...vars.map(([n]) => n), ...bindings.map((b) => b.name)];
  const options = { refresh, needs: NEEDS };
  /** Saves variables. `seen` is what they were on this page, to stop when somebody else changed one. */
  const send = async (changes: Record<string, EnvVar | null>, seen: Record<string, EnvVar | null | undefined>) => {
    const now = await get<PagesDetail>(path), current = now.deployment_configs?.[env];
    for (const name of Object.keys(changes)) {
      const problem = changedElsewhere(name, seen[name], current?.env_vars?.[name] ?? pagesBindings(current).find((b) => b.name === name));
      if (problem) throw new Error(problem);
    }
    await call({ method: 'PATCH', path, body: varsPatch(now, env, changes) });
  };
  // Values are taken from the form and not passed along, since the library remembers what is passed.
  const save = useAction(() => send({ [target]: { type: form!.type, value } }, { [target]: form!.old }), { success: 'Variable saved. The next deployment uses it', ...options, wait: true, onDone: () => setForm(null) });
  const parsed = parseEnv(file?.text ?? '');
  const names = Object.keys(parsed.vars);
  const empty = file?.type === 'secret_text' ? names.filter((n) => !parsed.vars[n]) : [];
  const paste = useAction(() => send(Object.fromEntries(names.map((n) => [n, { type: file!.type, value: parsed.vars[n] }])), file!.seen), { success: 'Variables saved. The next deployment uses them', ...options, wait: true, onDone: () => setFile(null) });
  const remove = useAction((name: string) => send({ [name]: null }, config?.env_vars ?? {}), { success: 'Variable deleted. The next deployment runs without it', ...options });
  const change = useAction(async ({ old, save }: { old?: Binding; save?: Binding }) => {
    const now = await get<PagesDetail>(path), current = now.deployment_configs?.[env];
    const before = pagesBindings(current), { name } = (save ?? old)!;
    const problem = changedElsewhere(name, old, before.find((b) => b.name === name) ?? current?.env_vars?.[name]);
    if (problem) throw new Error(problem);
    await call({ method: 'PATCH', path, body: pagesBindingPatch(now, env, save ? { save } : { remove: old }) });
    // What happens to the entries of a list is only documented for variables, so the result is checked.
    const after = pagesBindings((await get<PagesDetail>(path)).deployment_configs?.[env]);
    if (!save && after.some((b) => b.name === name)) throw new Error(`Cloudflare did not delete ${name}. Delete it in the Cloudflare dashboard.`);
    const lost = lostBindings([...before.filter((b) => b.name !== name), ...(save ? [save] : [])], after);
    if (lost.length) throw new Error(`Cloudflare did not keep ${lost.join(', ')}. Add ${lost.length === 1 ? 'it' : 'them'} again before the next deployment.`);
  }, { success: ({ save }) => (save ? 'Binding saved. The next deployment uses it' : 'Binding deleted. The next deployment runs without it'), ...options, inline: ({ save }) => !!save, onDone: ({ save }) => { if (save) setDialog(null); } });
  /** A new form does not start with the problem of the last one. */
  const show = (next: { old?: Binding }) => {
    if (!change.isPending) change.reset();
    setDialog(next);
  };
  const replaced = names.filter((n) => vars.some(([v]) => v === n));
  const target = form?.name.trim() ?? '';
  const clash = !form?.old && taken.includes(target);
  const hidden = form?.old?.type === 'secret_text';
  // A line break that was copied along with a secret would be invisible, and break the requests that use it.
  const value = form?.type === 'secret_text' ? form.value.trimEnd() : form?.value ?? '';
  const ready = !!form && validVarName(target) && !clash && ((form.type === 'plain_text' && !hidden) || !!value);
  const bound = names.filter((n) => bindings.some((b) => b.name === n));
  const usable = names.length > 0 && !parsed.bad.length && !empty.length && !bound.length;
  return (
    <div className="stack">
      <Card
        title={<Segmented label="Environment" value={env} onChange={setEnv} options={ENVS} />}
        actions={<><Button onClick={() => setFile({ text: '', type: 'plain_text', seen: config?.env_vars ?? {} })}>Paste .env</Button><Button onClick={() => setForm({ name: '', type: 'plain_text', value: '' })}><Plus size={14} /> Add variable</Button></>}
      >
        {config?.wrangler_config_hash && <p className="muted s-none">This project is set up by a Wrangler file. Change plain variables there, because the next deployment may replace what you set here.</p>}
        {!vars.length ? <Empty title={`No variables for ${env}`}>Builds and Functions can read variables. Secrets are hidden after you save them.</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Name</th><th>Value</th><th><span className="sr">Actions</span></th></tr></thead>
            <tbody>{vars.map(([name, v]) => (
              <tr key={name}>
                <td className="mono"><div className="cell">{name}</div></td>
                <td>{v.type === 'secret_text' ? <span className="tag plain">Secret</span> : <div className="cell mono" title={v.value}>{v.value || dash}</div>}</td>
                <td className="end">
                  {v.type === 'plain_text' && <CopyButton text={v.value} label={`Copy ${name}`} />}
                  <IconButton label={`Edit ${name}`} onClick={() => setForm({ name, type: v.type, value: v.type === 'secret_text' ? '' : v.value, old: v })}><Pencil size={14} /></IconButton>
                  <IconButton label={`Delete ${name}`} danger onClick={async () => { if (await ask({ title: `Delete ${name}?`, body: `The next ${env} deployment runs without it.${v.type === 'secret_text' ? ' Its value cannot be read back.' : ''}`, action: 'Delete variable' })) remove.mutate(name); }}><Trash2 size={14} /></IconButton>
                </td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
      <Card title="Bindings" actions={<Button onClick={() => show({})}><Plus size={14} /> Add binding</Button>}>
        {config?.wrangler_config_hash && <p className="muted s-none">This project is set up by a Wrangler file. Change bindings there, because the next deployment may replace what you set here.</p>}
        {!bindings.length ? <Empty title={`No bindings for ${env}`}>A binding gives Functions access to something else in this account, such as a KV namespace or a bucket.</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Name</th><th>Type</th><th>Points to</th><th><span className="sr">Actions</span></th></tr></thead>
            <tbody>{bindings.map((b) => (
              <tr key={b.type + b.name}>
                <td className="mono"><div className="cell" title={b.name}>{b.name}</div></td>
                <td className="muted">{bindingLabel(b.type)}</td>
                <td><Target binding={b} /></td>
                <td className="end">
                  {canEdit(b) && <IconButton label={`Edit ${b.name}`} onClick={() => show({ old: b })}><Pencil size={14} /></IconButton>}
                  <IconButton label={`Delete ${b.name}`} danger disabled={change.isPending} onClick={async () => { if (await ask({ title: `Delete ${b.name}?`, body: `The next ${env} deployment runs without it, and code that uses it may fail. What it points to is not deleted.`, action: 'Delete binding' })) change.mutate({ old: b }); }}><Trash2 size={14} /></IconButton>
                </td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
        <div className="table-foot"><span>A change applies from the next deployment. Other kinds of bindings can be added <button type="button" className="link go" onClick={() => bridge.openExternal(`https://dash.cloudflare.com/${account.id}/pages/view/${enc(projectName)}`)}>in the Cloudflare dashboard</button>.</span></div>
      </Card>
      {dialog && <BindingDialog old={dialog.old} taken={taken} busy={change.isPending} error={change.error} attempt={change.submittedAt} pages kinds={[...PAGES_KINDS, ...PAGES_MORE]} note="The next deployment uses it." onClose={() => setDialog(null)} onSave={(save) => change.mutate({ old: dialog.old, save })} />}
      {form && (
        <Dialog title={form.old ? `Edit ${form.name}` : 'Add variable'} stay={save.isPending} onClose={() => { if (!save.isPending) setForm(null); }} onSubmit={() => ready && save.mutate()} footer={<><Button disabled={save.isPending} onClick={() => setForm(null)}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending} disabled={!ready}>Save variable</Button></>}>
          {!form.old && <Field label="Name" hint={clash ? `${target} already exists.` : 'Letters, numbers and underscores.'}><input className="mono" value={form.name} spellCheck={false} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>}
          <Field label="Kind"><select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as EnvVar['type'] })}><option value="plain_text">Plain text</option><option value="secret_text">Secret, hidden after saving</option></select></Field>
          <Field label={hidden ? 'New value' : 'Value'} hint={!hidden ? undefined : form.type === 'plain_text' ? 'Cloudflare does not show the current value. Type it again to turn the secret into plain text.' : 'Cloudflare does not show the current value. Cancel to keep it.'}><textarea rows={3} value={form.value} spellCheck={false} onChange={(e) => setForm({ ...form, value: e.target.value })} /></Field>
        </Dialog>
      )}
      {file && (
        <Dialog wide title="Paste a .env file" stay={paste.isPending} onClose={() => { if (!paste.isPending) setFile(null); }} onSubmit={() => usable && paste.mutate()} footer={<><Button disabled={paste.isPending} onClick={() => setFile(null)}>Cancel</Button><Button type="submit" kind="primary" busy={paste.isPending} disabled={!usable}>{names.length ? `Save ${names.length} ${names.length === 1 ? 'variable' : 'variables'}` : 'Save variables'}</Button></>}>
          <Field label="Lines like NAME=value"><textarea rows={10} value={file.text} spellCheck={false} onChange={(e) => setFile({ ...file, text: e.target.value })} /></Field>
          {parsed.bad.length > 0 && <p role="alert" className="s-bad break">These lines are not variables: {parsed.bad.slice(0, 4).join(', ')}</p>}
          {empty.length > 0 && <p role="alert" className="s-bad break">Secrets need a value: {empty.join(', ')}</p>}
          {bound.length > 0 && <p role="alert" className="s-bad break">There are bindings with these names: {bound.join(', ')}</p>}
          {names.length > 0 && (
            <div className="stack tight">
              <span>These {names.length === 1 ? 'value was' : 'values were'} read:</span>
              <dl className="inset s-code kv-list s-row mono" tabIndex={0}>{names.map((n) => <div key={n} style={{ display: 'contents' }}><dt>{n}</dt><dd>{parsed.vars[n] || <span className="faint">Empty</span>}</dd></div>)}</dl>
            </div>
          )}
          {replaced.length > 0 && <p className="muted break">Replaces {replaced.join(', ')}. Other variables stay as they are.</p>}
          <Field label="Save them as"><select value={file.type} onChange={(e) => setFile({ ...file, type: e.target.value as EnvVar['type'] })}><option value="plain_text">Plain text</option><option value="secret_text">Secrets, hidden after saving</option></select></Field>
        </Dialog>
      )}
    </div>
  );
}

/* ---------- Settings ---------- */

/** The build settings as the form shows them. */
const asForm = (build?: PagesBuild | null) => ({ build_command: build?.build_command ?? '', destination_dir: build?.destination_dir ?? '', root_dir: build?.root_dir ?? '', build_caching: build?.build_caching ?? false });
type BuildForm = ReturnType<typeof asForm>;

function Settings({ open: { path, name, refresh }, project }: { open: Open; project: PagesDetail }) {
  const repo = project.source?.config;
  const shown = asForm(project.build_config);
  const [form, setForm] = useState(shown);
  const [branch, setBranch] = useState(project.production_branch ?? '');
  const touched = (Object.keys(shown) as (keyof BuildForm)[]).filter((k) => form[k] !== shown[k]);
  const changed = touched.length > 0;
  const options = { refresh, needs: NEEDS };
  const save = useAction(async () => {
    const now = await get<PagesDetail>(path), current = asForm(now.build_config);
    if (touched.some((k) => current[k] !== shown[k])) throw new Error('These settings were changed elsewhere in the meantime, so nothing was saved. The form shows the new ones now.');
    // The fields that the user left alone keep what Cloudflare has now.
    await call({ method: 'PATCH', path, body: buildPatch(now, Object.fromEntries(touched.map((k) => [k, form[k]]))) });
  }, { success: 'Settings saved. The next deployment uses them', ...options });
  const rename = useAction(() => call({ method: 'PATCH', path, body: { production_branch: branch.trim() } }), { success: 'Production branch saved', ...options });
  const purge = useAction(() => call({ method: 'POST', path: `${path}/purge_build_cache` }), { success: 'Build cache cleared', needs: NEEDS });
  const remove = useAction(() => call({ method: 'DELETE', path }), { success: 'Project deleted', refresh: refresh.slice(1), needs: NEEDS, onDone: () => leave(['pages', name], 'pages') });
  const text = (key: 'build_command' | 'destination_dir' | 'root_dir', placeholder: string) => <input className="mono" value={form[key]} placeholder={placeholder} spellCheck={false} onChange={(e) => setForm({ ...form, [key]: e.target.value })} />;
  return (
    <div className="stack">
      {repo ? (
        <Card title="Build" pad>
          <form className="stack" onSubmit={(e) => { e.preventDefault(); if (changed) save.mutate(); }}>
            <Field label="Build command" hint="Leave empty if the site needs no build.">{text('build_command', 'npm run build')}</Field>
            <div className="cols">
              <Field label="Output directory" hint="The folder with the finished site.">{text('destination_dir', 'dist')}</Field>
              <Field label="Root directory" hint="Where the build runs, if not at the top of the repository.">{text('root_dir', '/')}</Field>
            </div>
            <div className="row between"><span>Keep dependencies and build output between builds</span><Switch label="Build cache" checked={form.build_caching} onChange={(v) => setForm({ ...form, build_caching: v })} /></div>
            <div><Button type="submit" kind="primary" busy={save.isPending} disabled={!changed}>Save settings</Button></div>
          </form>
        </Card>
      ) : (
        <Card title="Production branch" pad>
          <form className="stack" onSubmit={async (e) => {
            e.preventDefault();
            if (await ask({ title: 'Change the production branch?', body: <>From now on, uploads for <span className="mono">{branch.trim()}</span> replace the live site, and uploads for other branches become previews.</>, action: 'Change branch' })) rename.mutate();
          }}>
            <Field label="Branch" hint="Uploads for this branch become the live site. Others become previews."><input className="mono" value={branch} spellCheck={false} onChange={(e) => setBranch(e.target.value)} /></Field>
            <div><Button type="submit" kind="primary" busy={rename.isPending} disabled={!branch.trim() || branch.trim() === project.production_branch}>Save branch</Button></div>
          </form>
        </Card>
      )}
      {repo && <BranchCard path={path} project={project} refresh={refresh} />}
      <PagesRuntime path={path} project={project} refresh={refresh} />
      <PreviewSignIn project={name} host={project.subdomain ?? `${name}.pages.dev`} />
      <Card>
        <VisitorFigures path={path} project={project} refresh={refresh} />
        {repo && (
          <div className="setting">
            <div className="grow"><h3>Clear the build cache</h3><p>The next build downloads everything again and takes longer.</p></div>
            <Button busy={purge.isPending} onClick={async () => { if (await ask({ title: 'Clear the build cache?', body: 'The live site is not affected. The next build downloads everything again and takes longer.', action: 'Clear cache' })) purge.mutate(); }}>Clear cache</Button>
          </div>
        )}
        <div className="setting">
          <div className="grow"><h3>Delete this project</h3><p>The site goes offline, and all deployments and variables are deleted.</p></div>
          <Button kind="danger" busy={remove.isPending} onClick={async () => {
            if (await ask({ title: `Delete ${name}?`, body: <>The site goes offline on {project.domains?.length ? project.domains.join(', ') : 'its address'}. All deployments, variables and secrets are deleted. This cannot be undone.</>, action: 'Delete project', typeToConfirm: name })) remove.mutate();
          }}><Trash2 size={14} /> Delete project</Button>
        </div>
      </Card>
    </div>
  );
}
