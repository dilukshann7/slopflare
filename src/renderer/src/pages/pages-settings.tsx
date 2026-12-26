import { Info } from 'lucide-react';
import { useState } from 'react';
import { useAccount } from '../lib/account';
import { call, explain, get, getAll, useAction } from '../lib/api';
import { dash } from '../lib/format';
import { analyticsPatch, branchForm, branchPatch, branchProblem, compatibilityOf, branchKept, cpuLimit, formChanged, patternProblem, pushDoes, runtimeForm, runtimeKept, runtimePatch, runtimeProblem, type BranchForm, type PreviewSetting, type RuntimeForm } from '../lib/pages-settings';
import { go } from '../lib/route';
import type { PagesConfig, PagesDetail, PagesEnv } from '../lib/storage';
import { splitLines } from '../lib/worker-settings';
import { ask, Badge, Button, Card, Dialog, Field, FormError, Segmented, Switch } from '../ui/kit';
import { useCompatibilityForm } from './worker-runtime';
import './worker-settings.css';

const NEEDS = 'Cloudflare Pages';

interface Props {
  path: string;
  project: PagesDetail;
  /** Everything that changes when the project does. */
  refresh: string[][];
}

/* ---------- Which branches are built ---------- */

const PREVIEWS: [PreviewSetting, string][] = [['all', 'Every branch'], ['custom', 'Only some branches'], ['none', 'No branch']];
const some = (text: string) => splitLines(text).join(', ');
const pathsInWords = (f: BranchForm) => (some(f.paths) === '*' && !some(f.notPaths) ? 'A change of any file starts a build' : `Only changes in ${some(f.paths)} start a build${some(f.notPaths) ? `, except in ${some(f.notPaths)}` : ''}`);

export function BranchCard({ path, project, refresh }: Props) {
  const [editing, setEditing] = useState(false);
  const form = branchForm(project), { type, config } = project.source!;
  return (
    <Card title="Branches" actions={<Button aria-label="Change which branches are built" onClick={() => setEditing(true)}>Change</Button>}>
      <dl className="kv-list ws-facts">
        <dt>Repository</dt><dd className="break">{config.repo_name ? `${config.owner}/${config.repo_name}` : dash} <span className="muted">on {type === 'gitlab' ? 'GitLab' : type === 'github' ? 'GitHub' : type}</span></dd>
        <dt>Production</dt><dd><span className="mono">{form.branch || dash}</span>{form.automatic ? ' goes live with every push' : ' is only deployed by hand'}</dd>
        <dt>Previews</dt><dd className="break">{form.previews === 'custom' ? `Only ${some(form.includes) || 'no branch'}${some(form.excludes) ? `, but not ${some(form.excludes)}` : ''}` : form.previews === 'none' ? 'Off' : 'Every other branch'}</dd>
        <dt>Files</dt><dd className="break">{pathsInWords(form)}</dd>
        <dt>Pull requests</dt><dd>{form.comments ? 'Cloudflare comments with the address of the preview' : 'No comments'}</dd>
      </dl>
      {editing && <BranchDialog path={path} project={project} refresh={refresh} onClose={() => setEditing(false)} />}
    </Card>
  );
}

function BranchDialog({ path, project, refresh, onClose }: Props & { onClose: () => void }) {
  const [start] = useState(() => branchForm(project));
  const [form, setForm] = useState(start);
  const [name, setName] = useState('');
  const problem = branchProblem(form), changed = formChanged(start, form), ok = changed && !problem;
  const save = useAction(async () => {
    await call({ method: 'PATCH', path, body: branchPatch(await get<PagesDetail>(path), start, form) });
    // Cloudflare ignores what it does not know, so the result is checked.
    if (!branchKept(await get<PagesDetail>(path), start, form)) throw new Error('Cloudflare did not keep all of these settings. Close this window to see what applies now.');
  }, { success: 'Branches saved', refresh, needs: NEEDS, inline: true, onDone: onClose });
  const set = <K extends keyof BranchForm>(key: K) => (value: BranchForm[K]) => setForm({ ...form, [key]: value });
  const list = (key: 'includes' | 'excludes' | 'paths' | 'notPaths', label: string, hint: string, placeholder: string) => (
    <Field label={label} hint={patternProblem(form[key]) ? <span className="wk-bad">{patternProblem(form[key])}</span> : hint}><textarea className="mono" rows={2} value={form[key]} placeholder={placeholder} spellCheck={false} onChange={(e) => set(key)(e.target.value)} /></Field>
  );
  const moved = form.branch.trim() !== start.branch && !!form.branch.trim();
  return (
    <Dialog wide title="Which branches are built" stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={() => ok && save.mutate()} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending} disabled={!ok}>Save branches</Button></>}>
      <div className="cols">
        <Field label="Production branch" hint="Its builds become the live site."><input className="mono" value={form.branch} spellCheck={false} onChange={(e) => set('branch')(e.target.value)} /></Field>
        <Field label="Previews" hint="Each preview gets an address of its own."><select value={form.previews} onChange={(e) => set('previews')(e.target.value as PreviewSetting)}>{PREVIEWS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field>
      </div>
      <div className="setting flat"><div className="grow"><h3>Go live with every push</h3><p>{form.automatic ? 'A push to the production branch is built and replaces the live site' : 'A push to the production branch does nothing. You deploy with Deploy now'}</p></div><Switch label="Go live with every push" checked={form.automatic} onChange={set('automatic')} /></div>
      {form.previews === 'custom' && <div className="cols">{list('includes', 'Build these branches', 'One per line. A * at the start or the end stands for anything.', 'feature/*')}{list('excludes', 'But not these', 'These count first.', 'dependabot/*')}</div>}
      <div className="cols">{list('paths', 'Watch these files', 'A push that changes none of them is not built.', '*')}{list('notPaths', 'But not these', 'Paths start at the top of the repository.', 'docs/*')}</div>
      <label className="check"><input type="checkbox" checked={form.comments} onChange={(e) => set('comments')(e.target.checked)} /> Comment on pull requests with the address of the preview</label>
      <Field label="Try a branch" hint={name.trim() ? <b>{problem ?? pushDoes(form, name.trim())}</b> : 'Type a name to see what a push to it does.'}><input className="mono" value={name} placeholder="feature/search" spellCheck={false} onChange={(e) => setName(e.target.value)} /></Field>
      {problem && !name.trim() && <p className="small wk-bad">{problem}</p>}
      {moved && <div className="note-box"><Info size={16} /><div>From the next push on, <span className="mono">{form.branch.trim()}</span> replaces the live site, and <span className="mono">{start.branch || 'the old branch'}</span> only makes previews. What is live now stays until then.</div></div>}
      <FormError error={save.error} attempt={save.submittedAt} />
    </Dialog>
  );
}

/* ---------- How Functions run ---------- */

const ENVS: [PagesEnv, string][] = [['production', 'Production'], ['preview', 'Previews']];
type Part = 'compatibility' | 'cpu' | 'placement' | 'limit' | 'image';

/** The same rules as for a Worker, but once for the live site and once for previews. */
export function PagesRuntime({ path, project, refresh }: Props) {
  const [env, setEnv] = useState<PagesEnv>('production');
  const [part, setPart] = useState<Part | null>(null);
  const config = project.deployment_configs?.[env], form = runtimeForm(config), { date, flags } = compatibilityOf(config);
  const row = (id: Part, title: string, text: string, label: string) => (
    <div className="setting"><div className="grow"><h3>{title}</h3><p className="break">{text}</p></div><Button aria-label={`Change ${label}`} onClick={() => setPart(id)}>Change</Button></div>
  );
  return (
    <Card title="Functions" actions={<Segmented label="Environment of the runtime" value={env} onChange={setEnv} options={ENVS} />}>
      {config?.wrangler_config_hash && <p className="muted s-none">This project is set up by a Wrangler file. Change these settings there, because the next deployment may replace what you set here.</p>}
      {row('compatibility', 'Compatibility', `${form.latest ? 'Takes the newest date with every deployment' : `Behaves like the runtime of ${date}`}${flags.length ? `, with ${flags.join(', ')}` : ''}`, 'the compatibility date and flags')}
      {row('cpu', 'CPU limit', cpuLimit(config), 'the CPU limit')}
      {row('placement', 'Placement', form.smart ? 'Smart: Cloudflare finds the best place' : 'Near the visitor', 'the placement')}
      {row('limit', 'When the free requests are used up', form.failOpen ? 'Static files are still sent, without running Functions' : 'Visitors see an error until midnight UTC', 'what happens at the daily limit')}
      {project.source && row('image', 'Build image', `Version ${form.image}`, 'the build image')}
      <div className="table-foot"><span>A change applies from the next deployment.</span></div>
      {part && <RuntimeDialog key={env} part={part} env={env} path={path} project={project} refresh={refresh} onClose={() => setPart(null)} />}
    </Card>
  );
}

const TITLES: Record<Part, string> = { compatibility: 'Compatibility', cpu: 'CPU limit', placement: 'Placement', limit: 'When the free requests are used up', image: 'Build image' };

function RuntimeDialog({ part, env, path, project, refresh, onClose }: Props & { part: Part; env: PagesEnv; onClose: () => void }) {
  // What somebody saw when the dialog was opened decides whether it was changed elsewhere.
  const [seen] = useState<PagesConfig | null | undefined>(() => project.deployment_configs?.[env]);
  const start = runtimeForm(seen);
  const [form, setForm] = useState<RuntimeForm>(start);
  const compatibility = useCompatibilityForm(compatibilityOf(seen));
  const problem = part === 'cpu' ? runtimeProblem(form, start) : null;
  const touched = formChanged(start, form);
  const ok = part === 'compatibility' ? compatibility.ok || (touched && !compatibility.pending) : touched && !problem;
  const save = useAction(async () => {
    const { body } = runtimePatch(await get<PagesDetail>(path), env, seen, form, compatibility.value);
    await call({ method: 'PATCH', path, body });
    if (!runtimeKept((await get<PagesDetail>(path)).deployment_configs?.[env], seen, form, compatibility.value)) throw new Error('Cloudflare did not keep this setting. Close this window to see what applies now.');
  }, { success: 'Saved. The next deployment uses it', refresh, needs: NEEDS, inline: true, onDone: onClose });
  const where = env === 'production' ? 'the live site' : 'previews';
  return (
    <Dialog wide={part === 'compatibility'} title={`${TITLES[part]}, ${env === 'production' ? 'production' : 'previews'}`} stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={() => ok && save.mutate()} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending} disabled={!ok}>Save</Button></>}>
      {part === 'compatibility' && (
        <>
          <label className="check"><input type="checkbox" checked={form.latest} onChange={(e) => setForm({ ...form, latest: e.target.checked })} /> Take the newest date with every deployment</label>
          {form.latest && <p className="small muted">New rules then apply without a look at them first. Without this, the date below stays until you change it.</p>}
          {compatibility.fields}
          <div className="note-box"><Info size={16} /><div>If the code relies on an earlier rule, Functions of {where} can fail after the next deployment.{env === 'production' ? ' Try it with previews first.' : ''} You can roll back under Deployments.</div></div>
        </>
      )}
      {part === 'cpu' && (
        <>
          <p className="muted">A limit protects you from a high bill if the code runs wild. It can only be set on the Workers Paid plan.</p>
          <Field label="CPU time per request, in milliseconds" hint={problem ? <span className="wk-bad">{problem}</span> : 'Without a limit it is 30,000. The most is 300,000, which is 5 minutes. Waiting for an answer does not count.'}><input inputMode="numeric" value={form.cpu} placeholder="30000" onChange={(e) => setForm({ ...form, cpu: e.target.value.trim() })} /></Field>
          <p className="small muted">A request that goes over the limit is stopped, and the visitor sees an error. The Functions tab shows how much time your requests need.</p>
        </>
      )}
      {part === 'placement' && (
        <>
          <Field label="Where Functions run" hint={form.smart ? 'Cloudflare measures which place makes the answers fastest. This helps if a Function asks the same server several times per request. It needs some traffic before it takes effect.' : 'Functions run in the location of Cloudflare that is closest to each visitor.'}><select value={form.smart ? 'smart' : 'off'} onChange={(e) => setForm({ ...form, smart: e.target.value === 'smart' })}><option value="off">Near the visitor</option><option value="smart">Smart</option></select></Field>
          {form.smart && <p className="small muted">If every request runs a middleware, static files are sent from that place too, which can make them slower.</p>}
        </>
      )}
      {part === 'limit' && (
        <>
          <p className="muted">On the free plan, Functions and Workers share 100,000 requests a day. After that, one of these happens until midnight UTC. The paid plan has no such limit.</p>
          <Field label="What visitors get" hint={form.failOpen ? 'Do not choose this if a Function checks who may see a page, because those checks are left out.' : 'The whole site can be unreachable for the rest of the day.'}><select value={form.failOpen ? 'open' : 'closed'} onChange={(e) => setForm({ ...form, failOpen: e.target.value === 'open' })}><option value="open">Static files, without Functions</option><option value="closed">An error page</option></select></Field>
        </>
      )}
      {part === 'image' && (
        <Field label="Version" hint={form.image === '3' ? 'The newest one. It gets updates by itself, so builds that need an old version of a tool have to name it.' : 'Cloudflare moves projects with this version to version 3 on February 23, 2027. Try version 3 with previews before that.'}><select value={form.image} onChange={(e) => setForm({ ...form, image: e.target.value })}><option value="3">3, the newest</option>{start.image === '1' && <option value="1">1, no longer used</option>}<option value="2">2</option></select></Field>
      )}
      <FormError error={save.error} attempt={save.submittedAt} />
    </Dialog>
  );
}

/* ---------- Visitor figures ---------- */

interface Site {
  site_tag: string;
  site_token: string;
  rules?: { host?: string }[] | null;
}

/** Cloudflare adds a small script to every page that counts visits without cookies. */
export function VisitorFigures({ path, project, refresh }: Props) {
  const account = useAccount();
  const on = !!project.build_config?.web_analytics_tag, host = project.subdomain ?? `${project.name}.pages.dev`;
  const change = useAction(async (next: boolean) => {
    const base = `/accounts/${account.id}/rum/site_info`;
    let site: Site | undefined;
    if (next) {
      // A second site for the same address would split the figures.
      try {
        site = (await getAll<Site>(`${base}/list`, {}, 50)).find((s) => s.rules?.some((r) => r.host === host)) ?? (await call<Site>({ method: 'POST', path: base, body: { host, auto_install: false } })).result;
      } catch (e) {
        throw new Error(explain(e, 'Account Settings'));
      }
      if (!site?.site_tag || !site.site_token) throw new Error('Cloudflare did not return the code for this site.');
    }
    await call({ method: 'PATCH', path, body: analyticsPatch(await get<PagesDetail>(path), site ? { tag: site.site_tag, token: site.site_token } : null) });
    if (!!(await get<PagesDetail>(path)).build_config?.web_analytics_tag !== next) throw new Error('Cloudflare did not keep this setting.');
  }, { success: (next) => (next ? 'Visits are counted from the next deployment on' : 'The next deployment no longer counts visits'), refresh: [...refresh, ['resource', `/accounts/${account.id}/rum/site_info/list`]], needs: NEEDS });
  return (
    <div className="setting">
      <div className="grow"><h3>Count visits{on && <Badge status="active" label="On" />}</h3><p>{on ? 'Every page loads a small script of Cloudflare that counts visits without cookies' : 'Cloudflare can add a small script to every page that counts visits and load times, without cookies'}</p></div>
      {on && <Button onClick={() => go('web-analytics')}>Open Web Analytics</Button>}
      <Switch label="Count visits" checked={on} disabled={change.isPending} onChange={async (next) => {
        if (await ask(next
          ? { title: 'Count visits of this site?', body: 'From the next deployment on, every page of the live site and of previews loads a script from Cloudflare. If your privacy policy lists such things, add it there.', action: 'Count visits', safe: true }
          : { title: 'Stop counting visits?', body: 'The next deployment leaves the script out. What was counted so far stays in Web Analytics.', action: 'Stop counting' })) change.mutate(next);
      }} />
    </div>
  );
}
