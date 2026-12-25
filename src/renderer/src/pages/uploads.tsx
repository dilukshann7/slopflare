import { useQueryClient } from '@tanstack/react-query';
import { CircleAlert, FileText, Folder, FolderOpen, Info, Upload as UploadIcon, X } from 'lucide-react';
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { SitePlan, Upload } from '../../../shared/types';
import { useAccount } from '../lib/account';
import { bridge, CfError, enc, explain, get } from '../lib/api';
import { bytes, num } from '../lib/format';
import type { PagesDetail } from '../lib/storage';
import { canCancel, isRunning, progressText, share, validBranch, whenDisconnected, withUpdate } from '../lib/uploads';
import { ask, Button, Card, Dialog, Field, FormError, IconButton, Segmented } from '../ui/kit';
import { toast } from '../ui/toast';
import './uploads.css';

/** Uploads go on when the page is left, so they are kept outside of it. Those that failed stay until the user hides them. */
let uploads: Upload[] = [];
const watchers = new Set<() => void>();
function change(next: Upload[]) {
  uploads = next;
  watchers.forEach((w) => w());
}
bridge.onUpload((u) => change(withUpdate(uploads, u)));
const watch = (cb: () => void) => { watchers.add(cb); return () => { watchers.delete(cb); }; };
const hide = (ids: string[]) => change(uploads.filter((u) => !ids.includes(u.id)));

export const uploadsNote = () => whenDisconnected(uploads);

function useUploads(kind: Upload['kind'], name?: string) {
  const account = useAccount();
  return useSyncExternalStore(watch, () => uploads).filter((u) => u.kind === kind && u.accountId === account.id && (name === undefined || u.name === name));
}

const failure = (u: Upload, needs: string) => explain(new CfError(u.failure?.errors ?? [], u.failure?.status ?? 0), needs);
const titleOf = (u: Upload) => (u.site ? `Folder “${u.site.folder}” as “${u.site.branch}”` : u.name);
const plural = (n: number, noun: string) => `${num(n)} ${noun}${n === 1 ? '' : 's'}`;

function UploadList({ title, list, needs, after }: { title: string; list: Upload[]; needs: string; after?: (u: Upload) => ReactNode }) {
  if (!list.length) return null;
  const over = !list.some(isRunning);
  return (
    <Card title={title} actions={over && <IconButton label="Hide" onClick={() => hide(list.map((u) => u.id))}><X size={16} /></IconButton>} pad>
      <div className="stack">
        {list.map((u) => (
          <div className="up-row" key={u.id}>
            <div className="grow">
              <div className="row between small"><span className="truncate" title={titleOf(u)}>{titleOf(u)}</span>{u.state !== 'error' && <span className="up-state">{progressText(u)}</span>}</div>
              {u.state === 'error' ? <p className="form-error small">{failure(u, needs)}</p>
                : u.state === 'done' && after ? after(u)
                : <div className={`upload ${u.step === 'publish' ? 'up-wait' : ''}`} role="progressbar" aria-label={`Upload of ${u.name}`} aria-valuenow={Math.round(share(u))}><i style={{ width: `${share(u)}%` }} /></div>}
            </div>
            {canCancel(u) && <Button onClick={() => bridge.cancelUpload(u.id)} aria-label={`Cancel the upload of ${u.name}`}>Cancel</Button>}
          </div>
        ))}
      </div>
    </Card>
  );
}

/* ---------- Stream ---------- */

const STREAM = 'Stream';

export function UploadVideo() {
  const account = useAccount();
  const client = useQueryClient();
  const upload = async () => {
    const results = await bridge.uploadVideos(account.id).catch((e: Error) => void toast.error(explain(e, STREAM)));
    if (!results) return;
    const done = results.filter((u) => u.state === 'done');
    const failed = results.filter((u) => u.state === 'error');
    hide(done.map((u) => u.id));
    if (done.length) toast.ok(`${done.length === 1 ? 'Video' : plural(done.length, 'video')} uploaded`);
    if (failed.length) toast.error(`${failed.length === 1 ? failed[0].name : plural(failed.length, 'video')} could not be uploaded. The Stream page shows why.`);
    await Promise.all(videoKeys(account.id).map((queryKey) => client.invalidateQueries({ queryKey })));
  };
  return <Button onClick={upload}><UploadIcon size={14} /> Upload video</Button>;
}

const videoKeys = (account: string) => [['resource', `/accounts/${account}/stream`], ['stream-usage', account]];

/** Videos on their way, above the list that they appear in. */
export function VideoUploads() {
  const account = useAccount();
  const client = useQueryClient();
  const list = useUploads('video');
  const done = list.filter((u) => u.state === 'done').length;
  // The list shows each video as soon as it has arrived, not only after the last one.
  useEffect(() => {
    if (done) for (const queryKey of videoKeys(account.id)) void client.invalidateQueries({ queryKey });
  }, [done, account.id, client]);
  return <UploadList title={list.some(isRunning) ? 'Uploading' : 'Upload finished with errors'} list={list} needs={STREAM} />;
}

/* ---------- Pages ---------- */

const PAGES = 'Cloudflare Pages';

/** Whether a site is on its way to a project. Cloudflare takes one after the other. */
export const useSending = (project: string) => useUploads('site', project).some(isRunning);

/** Uploads to one project. `live` is what the project says about its live site. */
export function SiteUploads({ project, live }: { project: string; live?: PagesDetail }) {
  const list = useUploads('site', project);
  const addressOf = (u: Upload) => (u.site?.branch === live?.production_branch && live?.subdomain ? `https://${live.subdomain}` : u.url);
  const title = list.some(isRunning) ? 'Uploading' : list.some((u) => u.state === 'error' && !u.unsure) ? 'Upload failed' : list.some((u) => u.unsure) ? 'Upload interrupted' : 'Upload finished';
  return (
    <UploadList title={title} list={list} needs={PAGES} after={(u) => {
      const address = addressOf(u);
      return <p className="small muted">{u.unfinished ? 'Cloudflare is still publishing this site. The list of deployments shows when it is ready.' : address && <button type="button" className="link go mono break" onClick={() => bridge.openExternal(address)}>{address.replace('https://', '')}</button>}</p>;
    }} />
  );
}

/** Asks for a folder, shows what is in it, and publishes it. `refresh` brings the project's page up to date. */
export function UploadSite({ project, refresh, onClose }: { project: PagesDetail; refresh: () => void; onClose: () => void }) {
  const account = useAccount();
  const [plan, setPlan] = useState<SitePlan | null>(null);
  const [looking, setLooking] = useState(false);
  const [error, setError] = useState<string>();
  const [target, setTarget] = useState<'production' | 'preview'>('production');
  const [branch, setBranch] = useState('preview');
  const [message, setMessage] = useState('');
  const production = project.production_branch ?? 'main';
  const live = target === 'production';
  const same = !live && branch.trim() === production;
  const ready = !!plan && !plan.problems.length && (live || (validBranch(branch.trim()) && !same));

  const choose = async () => {
    setLooking(true);
    setError(undefined);
    try {
      const found = await bridge.chooseSite({ accountId: account.id, project: project.name });
      if (found) setPlan(found);
    } catch (e) {
      setError(explain(e, PAGES));
    } finally {
      setLooking(false);
    }
  };
  const upload = async () => {
    if (!plan) return choose();
    if (!ready) return;
    setLooking(true);
    setError(undefined);
    let replaces: boolean;
    try {
      // Somebody else may have published a first version since this page was loaded.
      replaces = live && !!(project.canonical_deployment ?? (await get<PagesDetail>(`/accounts/${account.id}/pages/projects/${enc(project.name)}`)).canonical_deployment);
    } catch (e) {
      return setError(explain(e, PAGES));
    } finally {
      setLooking(false);
    }
    const doubts = plan.notes.map((note) => <p key={note} style={{ marginTop: 8 }}>{note}</p>);
    if ((replaces || doubts.length > 0) && !(await ask(replaces ? {
      title: 'Replace the live site?',
      body: <>The {plan.files === 1 ? 'file' : plural(plan.files, 'file')} from <b className="break">{plan.folder}</b> {plan.files === 1 ? 'becomes' : 'become'} the live site of <b>{project.name}</b>. Files that are not in this folder disappear from it. You can roll back to the earlier version in the list of deployments.{doubts}</>,
      action: 'Replace live site',
    } : { title: 'Upload this folder anyway?', body: <>Everybody who knows the address can open its files.{doubts}</>, action: 'Upload anyway' }))) return;
    onClose();
    hide(uploads.filter((u) => u.kind === 'site' && u.accountId === account.id && u.name === project.name).map((u) => u.id));
    const result = await bridge.deploySite({ id: plan.id, accountId: account.id, project: project.name, branch: live ? production : branch.trim(), message: message.trim() || undefined }).catch((e: Error) => void toast.error(explain(e, PAGES)));
    if (!result) return;
    if (result.state === 'done') toast.ok(result.unfinished ? 'Site uploaded. Cloudflare is still publishing it' : live ? 'Site uploaded. It is live now' : 'Preview uploaded');
    if (result.state === 'error') toast.error(result.unsure ? `It is not certain whether the site was published. The deployments of ${project.name} show it.` : `The site could not be uploaded. The page of ${project.name} shows why.`);
    refresh();
  };

  return (
    <Dialog title="Upload a site" onClose={onClose} onSubmit={upload} footer={<><Button onClick={onClose}>Cancel</Button>{plan ? <Button type="submit" kind="primary" disabled={!ready} busy={looking}>{live ? 'Upload to production' : 'Upload preview'}</Button> : <Button type="submit" kind="primary" busy={looking}>{looking ? 'Looking through the folder' : 'Choose folder'}</Button>}</>}>
      {plan ? <Plan plan={plan} busy={looking} onChoose={choose} /> : <p className="muted">Choose the folder with your finished site: the one that has index.html in it. If a tool builds your site, this is its output folder, often named dist, build, out or public. Nothing is sent before you agree.</p>}
      <FormError error={error} />
      {plan && !plan.problems.length && (
        <>
          <Segmented label="Publish as" value={target} onChange={setTarget} options={[['production', 'Production'], ['preview', 'Preview']]} />
          {live ? <p className="small muted">{project.canonical_deployment ? 'This replaces the live site for all visitors.' : <>This makes the site public at <span className="mono">{project.subdomain ?? `${project.name}.pages.dev`}</span>.</>}</p> : (
            <Field label="Name of the preview" hint={same ? `“${production}” is the production branch. Choose Production to replace the live site.` : 'It becomes part of the address. Another upload with the same name replaces this preview there. Everybody who knows the address can open it.'}><input className="mono" value={branch} spellCheck={false} onChange={(e) => setBranch(e.target.value)} /></Field>
          )}
          <Field label="Description (optional)" hint="Shown in the list of deployments."><input value={message} maxLength={128} placeholder="New start page" onChange={(e) => setMessage(e.target.value)} /></Field>
        </>
      )}
    </Dialog>
  );
}

const MOST_SHOWN = 100;

function Plan({ plan, busy, onChoose }: { plan: SitePlan; busy: boolean; onChoose: () => void }) {
  return (
    <>
      <div className="row between">
        <div className="row grow"><FolderOpen size={18} className="up-icon" /><div className="grow"><b className="break">{plan.folder}</b><div className="small muted">{plural(plan.files, 'file')}, {bytes(plan.bytes)}</div></div></div>
        <Button busy={busy} onClick={onChoose}>Choose another</Button>
      </div>
      {plan.problems.length > 0 && <div className="error-box bare" role="alert"><CircleAlert size={17} /><div className="grow stack tight"><strong>This folder cannot be uploaded</strong>{plan.problems.map((p) => <p key={p} className="small">{p}</p>)}</div></div>}
      {plan.notes.map((note) => <div className="note-box" key={note}><Info size={15} /><span className="break">{note}</span></div>)}
      {plan.entries.length > 0 && (
        <div className="inset up-files" tabIndex={0} role="group" aria-label="What will be uploaded">
          {plan.entries.slice(0, MOST_SHOWN).map((e) => (
            <div key={e.name}>{e.files === undefined ? <FileText size={13} /> : <Folder size={13} />}<span className="truncate mono" title={e.name}>{e.name}</span><span className="muted">{e.files !== undefined && `${plural(e.files, 'file')}, `}{bytes(e.bytes)}</span></div>
          ))}
          {plan.entries.length > MOST_SHOWN && <div className="muted">and {num(plan.entries.length - MOST_SHOWN)} more</div>}
        </div>
      )}
      {plan.settings.length > 0 && <p className="small muted">These files set up the site and are used, but visitors cannot open them: <span className="mono">{plan.settings.join(', ')}</span></p>}
      {plan.skipped.length > 0 && (
        <details className="up-skipped small">
          <summary>{plan.skipped.length === 1 ? '1 item is' : `${num(plan.skipped.length)} items are`} left out</summary>
          <dl className="kv-list">{plan.skipped.slice(0, MOST_SHOWN).map((s) => <div key={s.path}><dt className="mono break">{s.path}</dt><dd>{s.why}</dd></div>)}</dl>
          {plan.skipped.length > MOST_SHOWN && <p className="muted">and {num(plan.skipped.length - MOST_SHOWN)} more</p>}
        </details>
      )}
    </>
  );
}
