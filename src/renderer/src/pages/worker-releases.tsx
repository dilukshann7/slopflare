import { javascript } from '@codemirror/lang-javascript';
import { EditorState } from '@codemirror/state';
import { basicSetup, EditorView } from 'codemirror';
import { ArrowRight, ExternalLink, FileDiff, Split, Undo2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useAccount } from '../lib/account';
import { bridge, call, CfError, get, graphql, useAction, useApi } from '../lib/api';
import { ago, dash, dateTime, num, percent } from '../lib/format';
import {
  capital, changedFiles, changedSecrets, decodeText, nextStep, rollout, settingsChanges, shareProblem, split, trafficText, versionFigures, versionName, versionsOf,
  type Deployment, type ScriptVersion, type Share, type Version, type VersionDetail, type WorkerVersion,
} from '../lib/releases';
import { permissionName } from '../lib/token';
import { same } from '../lib/tunnel';
import { refused } from '../ui/figures';
import { ask, Async, Badge, Button, Card, Dialog, Empty, Field, FormError, IconButton, Segmented } from '../ui/kit';
import { toast } from '../ui/toast';
import { toDoc, theme } from './worker-editor';
import { versionKeys, versionsPath } from './worker-save-version';
import './worker-releases.css';

const NEEDS = 'Workers Scripts';
const DOCS = 'https://developers.cloudflare.com/workers/versions-and-deployments/gradual-deployments/';
const DAY = 86_400_000;

/* ---------- Changing live traffic ---------- */

interface Move {
  versions: Share[];
  message: string;
  /** The deployment that was on screen when the user decided. */
  seen?: string;
  done: string;
}

/** Creates a deployment, unless somebody else did so in the meantime. Resolves to false if the user stopped it. */
export function useTraffic(path: string, name: string, inline = false) {
  const account = useAccount();
  const keys = [['worker-deployments', account.id, name], ['worker-settings', account.id, name], ['worker-code', account.id, name], ['workers', account.id], ...versionKeys(account.id, name)];
  return useAction(async ({ versions, message, seen, done }: Move) => {
    const send = async (force?: boolean) => {
      const [now] = (await get<{ deployments: Deployment[] }>(`${path}/deployments`, { per_page: 1 })).deployments;
      if (now?.id !== seen) throw new Error('This Worker was deployed in the meantime, so nothing was changed. Look at what runs now, then try again.');
      await call({ method: 'POST', path: `${path}/deployments`, query: force ? { force: true } : undefined, body: { strategy: 'percentage', versions, annotations: { 'workers/message': message } } });
    };
    try {
      await send();
    } catch (error) {
      const secrets = error instanceof CfError ? changedSecrets(error.errors) : null;
      if (!secrets) throw error;
      if (!(await ask({
        title: 'Use the old secrets?',
        body: `${secrets.length ? `${secrets.join(', ')} ${secrets.length === 1 ? 'has' : 'have'}` : 'Some secrets have'} another value now than in this version. It would run with the old value, so requests fail if that one is no longer valid.`,
        action: 'Deploy anyway',
      }))) return false;
      await send(true);
    }
    toast.ok(done);
    return true;
  }, { refresh: keys, needs: NEEDS, inline });
}

/* ---------- Versions ---------- */

function useVersions(path: string, name: string) {
  const account = useAccount();
  return useApi(['worker-versions', account.id, name], async () => {
    const [list, details] = await Promise.all([
      get<{ items?: ScriptVersion[] }>(`${path}/versions`, { deployable: true }),
      // Adds messages, tags and addresses. The list is of use without them.
      get<WorkerVersion[]>(versionsPath(account.id, name), { per_page: 100 }).catch(() => []),
    ]);
    return versionsOf(list.items ?? [], details ?? []);
  });
}

const short = (id: string) => id.slice(0, 8);
const Name = ({ id, versions }: { id: string; versions: Version[] }) => {
  const n = versions.find((v) => v.id === id)?.number;
  return <span className="wr-name" title={id}>{n !== undefined && <b>{n}</b>}<span className="mono faint">{short(id)}</span></span>;
};

type Open = { kind: 'traffic'; id?: string } | { kind: 'code'; version: Version } | null;

/** The versions of a Worker and how the traffic is shared among them. */
export function Releases({ path, name, deployments }: { path: string; name: string; deployments?: Deployment[] }) {
  const query = useVersions(path, name);
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<Open>(null);
  const live = deployments?.[0];
  const versions = query.data ?? [];
  return (
    <>
      {live && <Running path={path} name={name} deployments={deployments} versions={versions} change={query.data && (() => setOpen({ kind: 'traffic' }))} />}
      <Card title={<><h2>Versions</h2>{query.data && <span className="count">{query.data.length >= 100 ? 'Latest 100' : num(query.data.length)}</span>}</>}>
        <Async query={query} rows={4} needs={NEEDS}>
          {(list) => !list.length ? <Empty title="No versions yet">Every change to the code or the settings is kept as a version.</Empty> : (
            <>
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Version</th><th>Message</th><th>By</th><th>Created</th><th><span className="sr">Actions</span></th></tr></thead>
                  <tbody>
                    {list.slice(0, all ? undefined : 6).map((v) => {
                      const share = live?.versions.find((s) => s.version_id === v.id)?.percentage;
                      const what = versionName(v.id, list);
                      return (
                        <tr key={v.id}>
                          <td><Name id={v.id} versions={list} /></td>
                          <td><div className="row"><div className="cell" title={v.message}>{v.message ?? <span className="faint">{dash}</span>}</div>{v.tag && <span className="tag plain wr-tag" title={v.tag}>{v.tag}</span>}</div></td>
                          <td className="muted"><div className="cell" title={v.author}>{v.author ?? dash}</div></td>
                          <td className="muted" title={dateTime(v.created_on)}>{ago(v.created_on)}</td>
                          <td className="end">
                            {v.url && <IconButton label={`Open the address of ${what}`} title="Open its own address" onClick={() => bridge.openExternal(v.url!)}><ExternalLink size={14} /></IconButton>}
                            <IconButton label={`View the code of ${what}`} title="View and compare the code" onClick={() => setOpen({ kind: 'code', version: v })}><FileDiff size={14} /></IconButton>
                            {share !== undefined ? <Badge status="active" label={share === 100 ? 'Live' : `Live ${share}%`} /> : <Button aria-label={`Send traffic to ${what}`} disabled={!live} onClick={() => setOpen({ kind: 'traffic', id: v.id })}>Send traffic</Button>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {!all && list.length > 6 && <div className="table-foot"><span>6 of {num(list.length)} versions</span><Button onClick={() => setAll(true)}>Show all</Button></div>}
            </>
          )}
        </Async>
      </Card>
      {open?.kind === 'traffic' && live && <Traffic path={path} name={name} live={live} versions={versions} start={open.id} onClose={() => setOpen(null)} />}
      {open?.kind === 'code' && <VersionCode name={name} version={open.version} versions={versions} live={live?.versions ?? []} onClose={() => setOpen(null)} />}
    </>
  );
}

/* ---------- What runs now ---------- */

function Running({ path, name, deployments, versions, change }: { path: string; name: string; deployments: Deployment[]; versions: Version[]; /** Undefined until the versions are known. */ change?: () => void }) {
  const account = useAccount();
  const live = deployments[0], shared = live.versions.length > 1;
  const traffic = useTraffic(path, name);
  const began = Date.parse(live.created_on), recent = began > Date.now() - DAY;
  const ids = live.versions.map((v) => v.version_id);
  const figures = useApi(['worker-version-figures', account.id, name, live.id], async () => {
    // Cloudflare does not document this field, so these figures have a request of their own and may be missing.
    const data = await graphql<{ viewer: { accounts: { versions: Parameters<typeof versionFigures>[0] }[] } }>(
      `query WorkerVersions($account: string, $name: string, $since: string, $until: string) {
        viewer { accounts(filter: { accountTag: $account }) {
          versions: workersInvocationsAdaptive(limit: 1000, filter: { scriptName: $name, datetime_geq: $since, datetime_leq: $until }) { dimensions { scriptVersion } sum { requests errors } }
        } }
      }`,
      { account: account.id, name, since: new Date(Math.max(began, Date.now() - DAY)).toISOString(), until: new Date().toISOString() },
    );
    return versionFigures(data.viewer.accounts[0]?.versions ?? [], ids);
  }, { poll: shared ? 60_000 : undefined });

  const way = rollout(deployments, versions);
  const now = way && live.versions.find((v) => v.version_id === way.to)!.percentage;
  const step = now && nextStep(now);
  const go = async (percentage: number, question: { title: string; more: string; action: string; done: string }) => {
    const { to, from } = way!;
    const next = percentage === 0 ? split(live.versions, from, 100) : split(live.versions, to, percentage, from);
    if (!(await ask({ title: question.title, body: `${trafficText(next, versions)} This changes live traffic within seconds. ${question.more}`, action: question.action, safe: true }))) return;
    traffic.mutate({ versions: next, seen: live.id, done: question.done, message: percentage === 0 ? `Back to ${versionName(from, versions)}` : `${percentage}% to ${versionName(to, versions)}` });
  };
  return (
    <Card title="Running now" actions={<Button disabled={!change || traffic.isPending} onClick={change}><Split size={14} /> {shared ? 'Change shares' : 'Split traffic'}</Button>}>
      <div className="wr-running">
        {shared && <div className="wr-bar" aria-hidden="true">{live.versions.map((v) => <i key={v.version_id} style={{ flexGrow: v.percentage }} />)}</div>}
        <div className="wr-shares">
          {live.versions.map((s) => {
            const v = versions.find((x) => x.id === s.version_id), own = figures.data?.[s.version_id];
            return (
              <section key={s.version_id} className="inset" aria-label={capital(versionName(s.version_id, versions))}>
                <div className="wr-about"><h3>{capital(versionName(s.version_id, versions))}</h3><p className="muted">{v?.message ?? 'No message'}{v?.tag && <> <span className="tag plain">{v.tag}</span></>}</p></div>
                <span className="wr-share">{s.percentage}%</span>
                {figures.data !== null && !figures.error && (
                  <dl>
                    <div><dt>Requests</dt><dd>{num(own?.requests)}</dd></div>
                    <div><dt>Errors</dt><dd>{num(own?.errors)}</dd></div>
                    <div><dt>Error rate</dt><dd>{own ? percent(own.errors, own.requests) : dash}</dd></div>
                  </dl>
                )}
              </section>
            );
          })}
        </div>
        {way && (
          <div className="row wrap">
            <Button disabled={traffic.isPending} onClick={() => go(0, { title: `Go back to ${versionName(way.from, versions)}?`, more: `${capital(versionName(way.to, versions))} stays saved. Data in KV, D1 and R2 does not change.`, action: 'Go back', done: `All requests run ${versionName(way.from, versions)} again` })}><Undo2 size={14} /> Go back to {versionName(way.from, versions)}</Button>
            <span className="grow" />
            {step && <Button disabled={traffic.isPending} onClick={() => go(step, { title: `Raise ${versionName(way.to, versions)} to ${step}%?`, more: '', action: `Raise to ${step}%`, done: `${capital(versionName(way.to, versions))} now gets ${step}%` })}>Raise to {step}% <ArrowRight size={14} /></Button>}
            <Button kind="primary" busy={traffic.isPending} onClick={() => go(100, { title: `Finish ${versionName(way.to, versions)} at 100%?`, more: `${capital(versionName(way.from, versions))} gets no more requests, and stays in the list so that you can go back.`, action: 'Finish at 100%', done: `All requests run ${versionName(way.to, versions)}` })}>Finish at 100%</Button>
          </div>
        )}
        <p className="muted small">
          {figures.error && refused(figures.error) ? `To see the requests and errors of each version, add the permission “${permissionName('Account Analytics Read')}” to your API token.`
            : figures.error || figures.data === null ? <>Requests and errors of each version are in the <button type="button" className="link" onClick={() => bridge.openExternal(`https://dash.cloudflare.com/${account.id}/workers/services/view/${name}/production/metrics`)}>Cloudflare dashboard</button>.</>
              : `Requests and errors ${recent ? `since ${shared ? 'the traffic was last changed' : 'it went live'} (${ago(live.created_on)})` : 'of the last 24 hours'}. The latest minutes can still be missing.`}
        </p>
        {shared && <Affinity />}
      </div>
    </Card>
  );
}

const Affinity = () => (
  <p className="muted small">Each request is shared out anew, so a visitor can change between versions. To keep visitors on one version, send the header <code>Cloudflare-Workers-Version-Key</code> with the same value each time. <button type="button" className="link" onClick={() => bridge.openExternal(`${DOCS}version-affinity/`)}>How to do this</button></p>
);

/* ---------- Dialog: shares ---------- */

const COMMON = ['1', '10', '25', '50', '100'];

function Traffic({ path, name, live, versions, start, onClose }: { path: string; name: string; live: Deployment; versions: Version[]; start?: string; onClose: () => void }) {
  const running = [...live.versions].sort((a, b) => b.percentage - a.percentage);
  // Versions that run can be older than the ones in the list.
  const list = [...versions, ...running.filter((r) => !versions.some((v) => v.id === r.version_id)).map((r): Version => ({ id: r.version_id }))];
  const [version, setVersion] = useState(() => start ?? (running.length > 1 ? running[1].version_id : list.find((v) => v.id !== running[0].version_id)?.id ?? running[0].version_id));
  const [share, setShare] = useState(() => (list.length < 2 ? '100' : String(live.versions.find((s) => s.version_id === version)?.percentage ?? 10)));
  const [chosen, setRest] = useState(running[0].version_id);
  const [message, setMessage] = useState('');
  const [attempt, setAttempt] = useState(0);
  // A change by somebody else has to be noticed even if the page has loaded it by itself. Once that was said, what is shown now counts.
  const [first, setFirst] = useState<string | null>(live.id);
  const traffic = useTraffic(path, name, true), busy = traffic.isPending;

  const rest = chosen !== version ? chosen : [...running.map((r) => r.version_id), ...list.map((v) => v.id)].find((id) => id !== version);
  const percentage = Number(share), wrong = shareProblem(share), whole = !wrong && percentage === 100;
  const next = !wrong && (whole || rest) ? split(live.versions, version, percentage, rest) : null;
  const problem = wrong ?? (!next ? 'There is no other version for the rest of the traffic. Use 100.' : same(next, live.versions) ? 'The traffic is already shared like this.' : null);
  const out = live.versions.filter((l) => !next?.some((n) => n.version_id === l.version_id)).map((l) => versionName(l.version_id, list));
  const option = (v: Version) => <option key={v.id} value={v.id}>{[capital(versionName(v.id, list)), v.number !== undefined && short(v.id), v.message && (v.message.length > 48 ? `${v.message.slice(0, 48)}…` : v.message), v.created_on && ago(v.created_on)].filter(Boolean).join(' · ')}</option>;
  return (
    <Dialog
      title={running.length > 1 ? 'Change shares' : 'Send traffic to a version'}
      stay={busy}
      onClose={() => { if (!busy) onClose(); }}
      onSubmit={() => {
        setAttempt((n) => n + 1);
        if (problem || busy) return;
        traffic.mutate({ versions: next!, seen: first ?? live.id, done: 'Live traffic changed', message: message.trim() || (whole ? `All traffic to ${versionName(version, list)}` : `${percentage}% to ${versionName(version, list)}`) }, {
          onSuccess: (done) => { if (done) onClose(); },
          onError: () => setFirst(null),
        });
      }}
      footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={busy}>Change live traffic</Button></>}
    >
      <p className="muted small">Now: {trafficText(live.versions, list)}</p>
      <Field label="Version"><select value={version} onChange={(e) => setVersion(e.target.value)}>{list.map(option)}</select></Field>
      <div className="wr-pick">
        <Field label="Share in percent"><input inputMode="decimal" autoComplete="off" value={share} aria-invalid={attempt > 0 && !!wrong} onChange={(e) => setShare(e.target.value)} /></Field>
        <Segmented label="Common shares" value={share} options={COMMON.map((n) => [n, `${n}%`])} onChange={setShare} />
      </div>
      {!whole && rest && <Field label="The rest goes to"><select value={rest} onChange={(e) => setRest(e.target.value)}>{list.filter((v) => v.id !== version).map(option)}</select></Field>}
      <Field label="Message" hint="Optional. Shown in the list of deployments."><input value={message} maxLength={250} onChange={(e) => setMessage(e.target.value)} /></Field>
      {next && !problem && (
        <div className="inset wr-effect">
          <p><b>{trafficText(next, list)}</b> {!!out.length && `${capital(out.join(' and '))} ${out.length === 1 ? 'gets' : 'get'} no more requests. `}This starts within seconds, everywhere.</p>
          <p className="muted small">Each version runs with its own code, variables and bindings. Data in KV, D1 and R2 is the same for all.</p>
          {!whole && <Affinity />}
        </div>
      )}
      <FormError error={(attempt > 0 && problem) || traffic.error} attempt={attempt} />
    </Dialog>
  );
}

/* ---------- Dialog: code of a version ---------- */

/** More lines make the window slow, and nobody reads them here. */
const SHOWN = 1500;
const SIGN = { same: ' ', old: '−', new: '+' };

function VersionCode({ name, version, versions, live, onClose }: { name: string; version: Version; versions: Version[]; live: Share[]; onClose: () => void }) {
  const account = useAccount();
  const others = versions.filter((v) => v.id !== version.id);
  const main = [...live].sort((a, b) => b.percentage - a.percentage).find((s) => others.some((v) => v.id === s.version_id));
  const [against, setAgainst] = useState(main?.version_id ?? others.find((v) => (v.number ?? 0) < (version.number ?? 0))?.id ?? others[0]?.id);
  const [view, setView] = useState<'changes' | 'code'>(against ? 'changes' : 'code');
  const load = (id: string) => get<VersionDetail>(`${versionsPath(account.id, name)}/${id}`, { include: 'modules' });
  const query = useApi(['worker-version', account.id, name, version.id], () => load(version.id));
  const other = useApi(['worker-version', account.id, name, against], () => load(against!), { enabled: view === 'changes' && !!against });
  const title = capital(versionName(version.id, versions));
  return (
    <Dialog wide title={title} onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      <p className="muted">{[version.message, version.tag && `Tag ${version.tag}`, version.author, dateTime(version.created_on)].filter(Boolean).join(' · ')}</p>
      {against && (
        <div className="row wrap between">
          <Segmented label="View" value={view} onChange={setView} options={[['changes', 'Changes'], ['code', 'Code']]} />
          {view === 'changes' && <label className="row small wr-against"><span>Compare with</span><select value={against} onChange={(e) => setAgainst(e.target.value)}>{others.map((v) => { const share = live.find((s) => s.version_id === v.id)?.percentage; return <option key={v.id} value={v.id}>{capital(versionName(v.id, versions))}{share ? `, ${share === 100 ? 'live' : `live ${share}%`}` : ''}</option>; })}</select></label>}
        </div>
      )}
      {view === 'code' || !against ? <Async query={query} bare rows={8} needs={NEEDS}>{(v) => <Files version={v} />}</Async> : (
        <Async query={query} bare rows={8} needs={NEEDS}>
          {(to) => <Async query={other} bare rows={8} needs={NEEDS}>{(from) => <Changes from={from} to={to} names={[versionName(against, versions), versionName(version.id, versions)]} />}</Async>}
        </Async>
      )}
    </Dialog>
  );
}

function Changes({ from, to, names: [before, after] }: { from: VersionDetail; to: VersionDetail; names: [string, string] }) {
  const files = changedFiles(from.modules ?? [], to.modules ?? []), settings = settingsChanges(from, to);
  let left = SHOWN;
  const lines = files.reduce((n, f) => n + (f.groups?.flat().length ?? 0), 0);
  if (!files.length && !settings.length) return <Empty title="No differences">{`${capital(before)} and ${after} have the same code and settings. Values of secrets are not compared, and neither are static files.`}</Empty>;
  return (
    <div className="wr-changes">
      {!!files.length && <p className="small muted">Lines with <b className="wr-new">+</b> are only in {after}, lines with <b className="wr-old">−</b> only in {before}.</p>}
      {!!settings.length && <section><h3>Settings</h3><ul className="wr-settings">{settings.map((s) => <li key={s}>{s}</li>)}</ul></section>}
      {files.map((f) => (
        <section key={f.name}>
          <h3 className="row"><span className="mono break">{f.name}</span>{f.state !== 'changed' && <span className="tag plain">{f.state === 'new' ? 'New file' : 'Removed'}</span>}</h3>
          {!f.groups ? <p className="muted small">This file is not text, so its content is not shown.</p> : left > 0 && (
            <div className="wr-diff" role="group" tabIndex={0} aria-label={`Changed lines of ${f.name}`}>
              {f.groups.map((group, i) => {
                const shown = group.slice(0, Math.max(0, left));
                left -= shown.length;
                return !!shown.length && <div key={i} className="wr-group">{shown.map((l, n) => <div key={n} className={`wr-${l.kind}`}><span>{l.from ?? ''}</span><span>{l.to ?? ''}</span><i>{SIGN[l.kind]}</i><code>{l.text || ' '}</code></div>)}</div>;
              })}
            </div>
          )}
        </section>
      ))}
      {lines > SHOWN && <p className="muted small">These are the first {num(SHOWN)} of {num(lines)} lines.</p>}
    </div>
  );
}

function Files({ version }: { version: VersionDetail }) {
  const files = version.modules ?? [];
  const [name, setName] = useState(version.main_module ?? files[0]?.name);
  const file = files.find((f) => f.name === name) ?? files[0];
  const text = file && decodeText(file);
  if (!file) return <Empty title="No code">This version has static files only.</Empty>;
  return (
    <div className="wr-changes">
      {files.length > 1 && <label className="row small wr-against"><span>File</span><select value={file.name} onChange={(e) => setName(e.target.value)}>{files.map((f) => <option key={f.name}>{f.name}</option>)}</select></label>}
      {text === undefined ? <Empty title="Not a text file">Use Wrangler to download it.</Empty> : <ReadOnly key={file.name} name={file.name} text={text} script={/javascript|json/.test(file.content_type)} />}
    </div>
  );
}

function ReadOnly({ name, text, script }: { name: string; text: string; script: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const view = new EditorView({
      parent: host.current!,
      state: EditorState.create({ doc: toDoc(text), extensions: [basicSetup, script ? javascript() : [], theme, EditorState.readOnly.of(true), EditorView.contentAttributes.of({ 'aria-label': `Code of ${name}` })] }),
    });
    return () => view.destroy();
  }, [name, text]);
  return <div className="wr-code" ref={host} />;
}
