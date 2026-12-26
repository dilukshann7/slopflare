import { Info, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useAccount } from '../lib/account';
import { bridge, call, enc, get, getAll, useAction, useApi, type CfError } from '../lib/api';
import { ago, dash, dateTime, num } from '../lib/format';
import {
  buildChanged, buildForm, buildProblem, buildSettingsPatch, buildVarProblem, DEPLOYS, hookAddress, MAX_BUILD_VARS, previewsPatch, PROVIDERS, settingsOf, splitLines,
  type BuildConfig, type BuildEnv, type BuildForm, type BuildVar, type DeployHook,
} from '../lib/worker-settings';
import { changedElsewhere } from '../lib/worker';
import { ask, Async, Button, Card, CopyButton, Dialog, Empty, Field, FormError, IconButton, Segmented, Switch } from '../ui/kit';
import { Builds, NoBuilds, useTriggers } from './worker-builds';

const NEEDS = 'Workers CI';
const ENVS: [BuildEnv, string][] = [['production', 'Production'], ['previews', 'Previews']];

interface Connected {
  /** Path of the build settings. The API for builds knows a Worker by its tag. */
  path: string;
  tag: string;
  config: BuildConfig;
  refresh: string[][];
}

const load = (path: string) => get<BuildConfig>(path);

/** Everything about building a Worker from its repository. */
export function WorkerBuilds({ name, tag, refresh }: { name: string; tag: string; /** What a finished build may have changed. */ refresh: string[][] }) {
  const account = useAccount();
  const triggers = useTriggers(tag);
  const path = `/accounts/${account.id}/builds/workers/${enc(tag)}`, key = ['worker-build-config', account.id, tag];
  const config = useApi(key, () => load(path).catch((e: CfError) => { if (e.status === 404) return null; throw e; }));
  const minutes = useApi(['build-minutes', account.id], () => get<{ has_reached_build_minutes_limit?: boolean | null; build_minutes_refresh_on?: string | null }>(`/accounts/${account.id}/builds/account/limits`));
  if (!triggers.data && triggers.error) return <Card title="Builds from Git"><div className="s-none"><NoBuilds error={triggers.error} /></div></Card>;
  if (!triggers.data || (config.isPending && !config.error)) return <Card title="Builds from Git"><Async query={triggers} rows={5}>{() => <Async query={config} rows={5}>{() => null}</Async>}</Async></Card>;
  if (!triggers.data.length && !config.data?.git_repository) {
    return (
      <Card title="Builds from Git">
        <Empty title="Not connected to a repository" action={<Button onClick={() => bridge.openExternal(`https://dash.cloudflare.com/${account.id}/workers/services/view/${enc(name)}/production/settings`)}>Connect in Cloudflare</Button>}>Connect a repository on GitHub or GitLab, and Cloudflare builds and deploys this Worker after every push. The connection has to be made in the browser, because you sign in to GitHub or GitLab there.</Empty>
      </Card>
    );
  }
  const used = minutes.data?.has_reached_build_minutes_limit;
  return (
    <div className="stack">
      {used && <div className="note-box"><Info size={16} /><div><b>The free build minutes are used up.</b> New builds do not start{minutes.data?.build_minutes_refresh_on ? ` until ${dateTime(minutes.data.build_minutes_refresh_on)}` : ' until next month'}. Deploying from a terminal still works.</div></div>}
      <Builds tag={tag} triggers={triggers.data} refresh={refresh} />
      {config.data ? <Settings path={path} tag={tag} config={config.data} refresh={[key]} /> : config.error && <Card title="Build settings"><Async query={config} needs={`${NEEDS} Read`}>{() => null}</Async></Card>}
      {config.data !== null && <DeployHooks path={path} tag={tag} branch={config.data?.git_repository?.branch ?? 'main'} />}
    </div>
  );
}

/* ---------- Settings ---------- */

function Settings({ config, ...rest }: Connected) {
  const [env, setEnv] = useState<BuildEnv>('production');
  const [editing, setEditing] = useState(false);
  const { path, refresh } = rest, options = { refresh, needs: NEEDS };
  const form = buildForm(config, env), settings = settingsOf(config, env), repo = config.git_repository;
  const legacy = env === 'previews' && !!config.previews_base_config?.proposed_deploy_command;
  const toggle = useAction(async (on: boolean) => {
    const now = await load(path);
    if (!!now.previews_enabled === on) throw new Error(`Previews were turned ${on ? 'on' : 'off'} elsewhere already.`);
    await call({ method: 'PATCH', path, body: previewsPatch(now, on) });
  }, { success: (on) => (on ? 'Previews turned on' : 'Previews turned off'), ...options });
  const purge = useAction(() => call({ method: 'POST', path: `${path}/purge_build_cache` }), { success: 'Build cache cleared', needs: NEEDS });
  const tokens = useTokens();
  const paths = splitLines(form.includes);
  return (
    <>
      <Card
        title={<><h2>Build settings</h2><Segmented label="Settings for" value={env} onChange={setEnv} options={ENVS} /></>}
        actions={<><Button busy={purge.isPending} onClick={async () => { if (await ask({ title: 'Clear the build cache?', body: 'What is live stays live. The next build downloads everything again and takes longer.', action: 'Clear cache' })) purge.mutate(); }}>Clear cache</Button><Button disabled={legacy || (env === 'previews' && !settings)} onClick={() => setEditing(true)}>Change settings</Button></>}
      >
        {env === 'previews' && (
          <div className="setting">
            <div className="grow"><h3>Build other branches</h3><p>Every push to a branch besides <span className="mono">{form.branch || 'the production branch'}</span> gets a preview with an address of its own</p></div>
            <Switch label="Build other branches" checked={!!config.previews_enabled} disabled={toggle.isPending || legacy} onChange={async (on) => {
              if (await ask(on
                ? { title: 'Build other branches?', body: 'Every push to another branch is built, which uses build minutes. Each preview has a public address, unless you put previews behind a sign-in under Domains.', action: 'Turn on previews', safe: true }
                : { title: 'Stop building other branches?', body: 'New pushes to other branches are not built any more. Previews that exist keep their address, and so does what is live.', action: 'Turn off previews' })) toggle.mutate(on);
            }} />
          </div>
        )}
        {legacy ? <div className="s-none"><p className="muted">This Worker still has the earlier kind of previews. Change to the new kind in the Cloudflare dashboard, under the settings of its builds. That cannot be undone, so Slopflare does not do it for you.</p></div> : !settings ? <div className="s-none"><p className="muted">Previews have no settings yet. When you turn them on, they start with the build command of production and deploy with <span className="mono">{DEPLOYS.previews}</span>.</p></div> : (
          <dl className="kv-list ws-facts">
            {env === 'production' && <><dt>Repository</dt><dd className="break">{repo?.repo_name ? `${[repo.provider_account_name, repo.repo_name].filter(Boolean).join('/')}` : dash}{repo?.provider_type && <span className="muted"> on {PROVIDERS[repo.provider_type] ?? repo.provider_type}</span>}</dd><dt>Production branch</dt><dd className="mono break">{form.branch || dash}</dd></>}
            <dt>Build command</dt><dd className="mono break">{form.build || <span className="faint">None</span>}</dd>
            <dt>Deploy command</dt><dd className="mono break">{form.deploy}</dd>
            <dt>Folder</dt><dd className="mono break">{form.root || <span className="faint">Top of the repository</span>}</dd>
            <dt>Builds after changes in</dt><dd className="break">{paths.join() === '*' ? 'Any file' : <span className="mono">{paths.join(', ')}</span>}{form.excludes && <> but not in <span className="mono">{splitLines(form.excludes).join(', ')}</span></>}</dd>
            <dt>Build cache</dt><dd>{form.cache ? 'On' : 'Off'}</dd>
            <dt>Deploys with</dt><dd className="break">{tokens.data?.find((t) => t.build_token_uuid === form.token)?.build_token_name ?? (form.token ? 'A build token' : <span className="faint">No build token</span>)}</dd>
          </dl>
        )}
      </Card>
      {!!settings && !legacy && <Variables key={env} {...rest} config={config} env={env} />}
      {editing && <SettingsDialog {...rest} config={config} env={env} onClose={() => setEditing(false)} />}
    </>
  );
}

/** The tokens that builds deploy with. Only their names: Cloudflare never shows the values. */
function useTokens() {
  const account = useAccount();
  return useApi(['build-tokens', account.id], () => getAll<{ build_token_uuid: string; build_token_name: string }>(`/accounts/${account.id}/builds/tokens`, {}, 100));
}

function SettingsDialog({ path, config, env, refresh, onClose }: Connected & { env: BuildEnv; onClose: () => void }) {
  const [start] = useState(() => buildForm(config, env));
  const [form, setForm] = useState(start);
  const tokens = useTokens();
  const problem = buildProblem(form), ok = !problem && buildChanged(start, form);
  const save = useAction(async () => call({ method: 'PATCH', path, body: buildSettingsPatch(await load(path), env, start, form) }), { success: env === 'production' ? 'Settings saved. The next build uses them' : 'Settings saved for new previews', refresh, needs: NEEDS, inline: true, onDone: onClose });
  const text = (field: 'branch' | 'build' | 'deploy' | 'root', placeholder: string) => <input className="mono" value={form[field]} placeholder={placeholder} spellCheck={false} onChange={(e) => setForm({ ...form, [field]: e.target.value })} />;
  const paths = (field: 'includes' | 'excludes') => <textarea rows={3} className="mono" value={form[field]} spellCheck={false} onChange={(e) => setForm({ ...form, [field]: e.target.value } as BuildForm)} />;
  return (
    <Dialog wide title={env === 'production' ? 'Build settings for production' : 'Build settings for previews'} stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={() => ok && save.mutate()} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending} disabled={!ok}>Save settings</Button></>}>
      {env === 'production' && <Field label="Production branch" hint="A push to this branch replaces what is live.">{text('branch', 'main')}</Field>}
      {form.branch.trim() !== start.branch && form.branch.trim() && <div className="note-box"><Info size={16} /><div>From now on, a push to <b className="break">{form.branch.trim()}</b> goes live. Pushes to <b className="break">{start.branch}</b> no longer do, and become previews if these are on.</div></div>}
      <div className="cols">
        <Field label="Build command" hint="Leave it empty if nothing has to be built.">{text('build', 'npm run build')}</Field>
        <Field label="Deploy command" hint={env === 'production' ? 'Runs after the build and puts the Worker live.' : 'Runs after the build and makes the preview.'}>{text('deploy', DEPLOYS[env])}</Field>
      </div>
      <Field label="Folder" hint="Where both commands run. Leave it empty for the top of the repository.">{text('root', 'apps/api')}</Field>
      <div className="cols">
        <Field label="Build after changes in" hint="One path per line. * stands for any text, and alone for every file.">{paths('includes')}</Field>
        <Field label="But not in" hint="These count first. For example docs/*">{paths('excludes')}</Field>
      </div>
      {!!tokens.data?.length && (
        <Field label="Deploys with" hint="The API token that the build uses. It has to be allowed to change this Worker.">
          <select value={form.token} onChange={(e) => setForm({ ...form, token: e.target.value })}>
            {!tokens.data.some((t) => t.build_token_uuid === form.token) && <option value={form.token}>{form.token ? 'Another build token' : 'Choose one'}</option>}
            {tokens.data.map((t) => <option key={t.build_token_uuid} value={t.build_token_uuid}>{t.build_token_name}</option>)}
          </select>
        </Field>
      )}
      <div className="row between"><span>Keep dependencies between builds, which makes them faster</span><Switch label="Build cache" checked={form.cache} onChange={(cache) => setForm({ ...form, cache })} /></div>
      {problem && <p className="small wk-bad">{problem}</p>}
      <p className="muted small">What is live does not change now. {env === 'production' ? 'The next build uses these settings.' : 'These settings apply to previews that are made from now on. Previews that exist keep theirs.'}</p>
      <FormError error={save.error} attempt={save.submittedAt} />
    </Dialog>
  );
}

/* ---------- Build variables ---------- */

function Variables({ path, config, env, refresh }: Connected & { env: BuildEnv }) {
  const [dialog, setDialog] = useState<{ name?: string; old?: BuildVar } | null>(null);
  const list = Object.entries(settingsOf(config, env)?.environment_variables ?? {}).sort(([a], [b]) => a.localeCompare(b));
  const send = async (name: string, next: BuildVar | null, seen?: BuildVar) => {
    const now = await load(path), problem = changedElsewhere(name, seen, settingsOf(now, env)?.environment_variables?.[name]);
    if (problem) throw new Error(problem);
    await call({ method: 'PATCH', path, body: { [env === 'production' ? 'production_settings' : 'previews_base_config']: { environment_variables: { [name]: next && { is_secret: next.is_secret, value: next.value } } } } });
  };
  const remove = useAction(({ name, old }: { name: string; old: BuildVar }) => send(name, null, old), { success: ({ name }) => `${name} deleted`, refresh, needs: NEEDS });
  const where = env === 'production' ? 'production builds' : 'preview builds';
  return (
    <Card title={<><h2>Variables for {where}</h2>{list.length > 0 && <span className="count">{num(list.length)}</span>}</>} actions={<Button disabled={list.length >= MAX_BUILD_VARS} onClick={() => setDialog({})}><Plus size={14} /> Add variable</Button>}>
      {!list.length ? <Empty title={`No variables for ${where}`}>The commands of a build can read them, for example a token for private packages. The running Worker does not see them: its variables are under Settings.</Empty> : (
        <div className="table-wrap"><table>
          <thead><tr><th>Name</th><th>Value</th><th><span className="sr">Actions</span></th></tr></thead>
          <tbody>{list.map(([name, v]) => (
            <tr key={name}>
              <td className="mono"><div className="cell" title={name}>{name}</div></td>
              <td>{v.is_secret ? <span className="tag plain">Secret</span> : <div className="cell mono" title={v.value ?? ''}>{v.value || dash}</div>}</td>
              <td className="end">
                <IconButton label={`Edit ${name}`} onClick={() => setDialog({ name, old: v })}><Pencil size={14} /></IconButton>
                <IconButton label={`Delete ${name}`} danger disabled={remove.isPending} onClick={async () => { if (await ask({ title: `Delete ${name}?`, body: `${env === 'production' ? 'The next build runs without it and can fail. What is live does not change.' : 'Previews that are made from now on are built without it, which can fail. Previews that exist keep it.'}${v.is_secret ? ' The value cannot be read back.' : ''}`, action: 'Delete variable' })) remove.mutate({ name, old: v }); }}><Trash2 size={14} /></IconButton>
              </td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {env === 'previews' && list.length > 0 && <div className="table-foot"><span>New previews start with these variables. Previews that exist keep their own, also if you change or delete a secret here.</span></div>}
      {list.length >= MAX_BUILD_VARS && <div className="table-foot"><span>Cloudflare allows {MAX_BUILD_VARS} variables for builds.</span></div>}
      {dialog && <VariableDialog {...dialog} env={env} taken={list.map(([n]) => n)} send={send} refresh={refresh} onClose={() => setDialog(null)} />}
    </Card>
  );
}

function VariableDialog({ env, name, old, taken, send, refresh, onClose }: { env: BuildEnv; name?: string; old?: BuildVar; taken: string[]; send: (name: string, next: BuildVar, seen?: BuildVar) => Promise<void>; refresh: string[][]; onClose: () => void }) {
  const [key, setKey] = useState(name ?? '');
  const [text, setText] = useState(old?.value ?? '');
  const [secret, setSecret] = useState(old?.is_secret ?? false);
  // A line break that was copied along with a secret would be invisible.
  const value = secret ? text.trimEnd() : text;
  const problem = buildVarProblem(key, value, secret, name ? [] : taken);
  const ok = problem === null && (!old || value !== (old.value ?? '') || secret !== old.is_secret) && !(old?.is_secret && !value);
  const save = useAction(() => send(key, { is_secret: secret, value }, old), { success: env === 'production' ? 'Variable saved. The next build uses it' : 'Variable saved for new previews', refresh, needs: NEEDS, inline: true, onDone: onClose });
  return (
    <Dialog title={name ? `Edit ${name}` : 'Add variable'} stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={() => ok && save.mutate()} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending} disabled={!ok}>Save variable</Button></>}>
      {!name && <Field label="Name" hint={problem ? <span className="wk-bad">{problem}</span> : 'Letters, numbers and underscores.'}><input className="mono" value={key} placeholder="NPM_TOKEN" spellCheck={false} onChange={(e) => setKey(e.target.value.trim())} /></Field>}
      <Field label={old?.is_secret ? 'New value' : 'Value'} hint={old?.is_secret ? 'Cloudflare does not show the current value.' : secret ? 'Nobody can view it after saving.' : 'Everyone with access to this account can read it.'}><textarea rows={3} value={text} spellCheck={false} onChange={(e) => setText(e.target.value)} /></Field>
      <label className="check"><input type="checkbox" checked={secret} onChange={(e) => setSecret(e.target.checked)} /> Secret, hidden after saving</label>
      {name && problem && <p className="small wk-bad">{problem}</p>}
      {env === 'previews' && <p className="muted small">It applies to previews that are made from now on. Previews that exist keep what they have.</p>}
      <FormError error={save.error} attempt={save.submittedAt} />
    </Dialog>
  );
}

/* ---------- Deploy hooks ---------- */

function DeployHooks({ path, tag, branch }: { path: string; tag: string; branch: string }) {
  const account = useAccount();
  const key = ['deploy-hooks', account.id, tag], list = `${path}/deploy_hooks`;
  const query = useApi(key, async () => (await get<DeployHook[] | null>(list)) ?? []);
  const [dialog, setDialog] = useState<DeployHook | 'new' | null>(null);
  const remove = useAction((id: string) => call({ method: 'DELETE', path: `${list}/${enc(id)}` }), { success: 'Deploy hook deleted', refresh: [key], needs: NEEDS });
  const add = <Button onClick={() => setDialog('new')}><Plus size={14} /> Add deploy hook</Button>;
  return (
    <Card title={<><h2>Deploy hooks</h2>{!!query.data?.length && <span className="count">{num(query.data.length)}</span>}</>} actions={!!query.data?.length && add}>
      <Async query={query} rows={2} needs={`${NEEDS} Write`}>
        {(hooks) => !hooks.length ? <Empty title="No deploy hooks" action={add}>A deploy hook is a secret address that starts a build, for example when an article is published in your content system.</Empty> : (
          <>
            <div className="table-wrap"><table>
              <thead><tr><th>Name</th><th>Builds</th><th>Last build</th><th><span className="sr">Actions</span></th></tr></thead>
              <tbody>{hooks.map((h) => (
                <tr key={h.deploy_hook_uuid}>
                  <td><div className="cell" title={h.deploy_hook_name}>{h.deploy_hook_name}</div></td>
                  <td className="mono"><div className="cell" title={h.branch}>{h.branch}</div></td>
                  <td className="muted" title={h.latest_build?.created_on && dateTime(h.latest_build.created_on)}>{h.latest_build?.created_on ? ago(h.latest_build.created_on) : 'Never'}</td>
                  <td className="end">
                    <CopyButton secret text={hookAddress(h.deploy_hook_uuid)} label={`Copy the address of ${h.deploy_hook_name}`} />
                    <IconButton label={`Edit ${h.deploy_hook_name}`} onClick={() => setDialog(h)}><Pencil size={14} /></IconButton>
                    <IconButton label={`Delete ${h.deploy_hook_name}`} danger disabled={remove.isPending} onClick={async () => { if (await ask({ title: `Delete ${h.deploy_hook_name}?`, body: 'Its address stops working at once, and whatever calls it no longer starts builds. A new hook gets another address.', action: 'Delete deploy hook' })) remove.mutate(h.deploy_hook_uuid); }}><Trash2 size={14} /></IconButton>
                  </td>
                </tr>
              ))}</tbody>
            </table></div>
            <div className="table-foot"><span>A POST request to the address starts a build, without any login. Whoever has it can start builds, so treat it like a password.</span></div>
          </>
        )}
      </Async>
      {dialog && <HookDialog list={list} old={dialog === 'new' ? undefined : dialog} branch={branch} refresh={[key]} onClose={() => setDialog(null)} />}
    </Card>
  );
}

function HookDialog({ list, old, branch: main, refresh, onClose }: { list: string; old?: DeployHook; branch: string; refresh: string[][]; onClose: () => void }) {
  const [name, setName] = useState(old?.deploy_hook_name ?? '');
  const [branch, setBranch] = useState(old?.branch ?? main);
  const body = { deploy_hook_name: name.trim(), branch: branch.trim() };
  const ok = !!body.deploy_hook_name && body.deploy_hook_name.length <= 58 && !!body.branch && (!old || body.deploy_hook_name !== old.deploy_hook_name || body.branch !== old.branch);
  const save = useAction(async () => {
    if (!old) return call({ method: 'POST', path: list, body });
    const now = ((await get<DeployHook[] | null>(list)) ?? []).find((h) => h.deploy_hook_uuid === old.deploy_hook_uuid);
    if (!now) throw new Error('This deploy hook was deleted elsewhere in the meantime.');
    if (now.deploy_hook_name !== old.deploy_hook_name || now.branch !== old.branch) throw new Error('This deploy hook was changed elsewhere in the meantime, so nothing was saved. Close this window to see the new one.');
    return call({ method: 'PUT', path: `${list}/${enc(old.deploy_hook_uuid)}`, body });
  }, { success: old ? 'Deploy hook saved' : 'Deploy hook added. Copy its address from the list', refresh, needs: NEEDS, inline: true, onDone: onClose });
  return (
    <Dialog title={old ? 'Edit deploy hook' : 'Add deploy hook'} stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={() => ok && save.mutate()} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending} disabled={!ok}>{old ? 'Save deploy hook' : 'Add deploy hook'}</Button></>}>
      <Field label="Name" hint={body.deploy_hook_name.length > 58 ? <span className="wk-bad">Use at most 58 characters.</span> : 'What starts the builds, such as “Website editor”.'}><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="Branch" hint={body.branch === main ? 'Each call builds the newest commit of this branch and puts it live.' : 'Each call builds the newest commit of this branch as a preview.'}><input className="mono" value={branch} spellCheck={false} onChange={(e) => setBranch(e.target.value)} /></Field>
      {!old && <p className="muted small">The address works without a login, at most 10 times a minute. Builds use the build minutes of your plan.</p>}
      <FormError error={save.error} attempt={save.submittedAt} />
    </Dialog>
  );
}
