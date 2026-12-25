import { useQueryClient } from '@tanstack/react-query';
import { CircleAlert, FileText, Folder, HardDrive, Info, Pause, Play, RotateCw, TriangleAlert, Trash2, Upload as UploadIcon, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { ApiResponse, BucketFiles, BucketPlan, Download, DownloadPlan, UnfinishedUpload, Upload } from '../../../shared/types';
import { useAccount } from '../lib/account';
import { bridge, CfError, explain, useAction, useApi } from '../lib/api';
import { ago, bytes, dateTime, num, visible } from '../lib/format';
import { go } from '../lib/route';
import { downloading, downloadNews, downloadText, keep, plain, sends, tooSmall, uploadNews, type News } from '../lib/transfers';
import { files as count, isRunning, progressText, share } from '../lib/uploads';
import { ask, Async, Button, Card, Dialog, IconButton, Segmented } from '../ui/kit';
import { toast } from '../ui/toast';
import './r2-parts.css';
import { failure, hideUploads, useUploads } from './uploads';

const NEEDS = 'Workers R2 Storage';
const READS = `${NEEDS} Read`;
const MOST_SHOWN = 100;
const saves = keep<Download>(bridge.onDownload);

export interface BucketPlace {
  name: string;
  jurisdiction: string;
}

const tell = ({ ok, error }: News) => { if (ok) toast.ok(ok); if (error) toast.error(error); };

/** The answer of the main process, or the error that Cloudflare gave it. Null if the person cancelled. */
async function answer<T>(work: Promise<ApiResponse<T>>) {
  const res = await work;
  if (!res.ok) throw new CfError(res.errors, res.status);
  return res.result as T;
}

const unfinished = (account: string, { bucket, jurisdiction }: { bucket: string; jurisdiction: string }) => ['r2-unfinished', account, bucket, jurisdiction];

type Question = { up: BucketPlan } | { down: DownloadPlan };

/** Everything that brings files into the open folder of a bucket, or from there to this computer. `refresh` loads the list of files again. */
export function useTransfers({ name, jurisdiction }: BucketPlace, prefix: string, refresh: () => Promise<unknown>) {
  const account = useAccount();
  const client = useQueryClient();
  const target = { accountId: account.id, bucket: name, prefix, jurisdiction };
  const here = ({ r2 }: { r2?: BucketFiles }) => r2?.bucket === name && r2.jurisdiction === jurisdiction;
  const uploads = useUploads('r2').filter(here);
  const downloads = saves.use().filter((d) => d.accountId === account.id && here(d));
  const [looking, setLooking] = useState<'up' | 'down' | null>(null);
  const [question, setQuestion] = useState<Question | null>(null);
  // Files that need no question are sent at once, and the answer comes only at the end.
  useEffect(() => setLooking(null), [uploads.length]);

  /** Waits for the end, and tells what became of the files. The page may be another one by then. */
  const follow = async (work: Promise<Upload>) => {
    const u = await work.catch((e: Error) => void toast.error(explain(e, NEEDS)));
    if (!u) return;
    tell(uploadNews(u));
    if (u.state === 'done' && !u.r2!.failed) hideUploads([u.id]);
    await Promise.all([refresh(), client.invalidateQueries({ queryKey: unfinished(account.id, target) })]);
  };
  const followSave = async (work: Promise<Download>) => {
    const d = await work.catch((e: Error) => void toast.error(explain(e, READS)));
    if (!d) return;
    tell(downloadNews(d));
    if (d.state === 'done' && !d.r2.failed) saves.hide([d.id]);
  };
  const look = async (way: 'up' | 'down', work: () => Promise<void>) => {
    if (looking) return;
    setLooking(way);
    try {
      await work();
    } catch (e) {
      toast.error(explain(e, way === 'up' ? NEEDS : READS));
    } finally {
      setLooking(null);
    }
  };
  const consider = (plan: BucketPlan | null) => { if (plan) setQuestion({ up: plan }); };

  return {
    uploads, downloads, looking, question,
    close: () => setQuestion(null),
    upload: () => look('up', async () => {
      const found = await answer(bridge.uploadToR2(target));
      if (found?.plan) consider(found.plan);
      if (found?.upload) await follow(Promise.resolve(found.upload));
    }),
    uploadFolder: () => look('up', async () => consider(await answer(bridge.chooseForR2(target)))),
    drop: (files: File[]) => look('up', async () => consider(await answer(bridge.dropForR2(files, target)))),
    send: (id: string, existing: 'replace' | 'keep') => { setQuestion(null); void follow(bridge.sendToR2(id, existing)); },
    download: (files: { key: string; size: number; rare?: boolean; packed?: boolean }[], folders: string[]) => look('down', async () => {
      const plan = await answer(bridge.chooseFromR2({ ...target, files, folders }));
      if (!plan) return;
      if (folders.length || !plain(plan)) setQuestion({ down: plan });
      else void followSave(bridge.saveFromR2(plan.id));
    }),
    save: (id: string) => { setQuestion(null); void followSave(bridge.saveFromR2(id)); },
    again: (u: Upload) => { hideUploads([u.id]); void follow(bridge.uploadAgain(u.id)); },
    saveAgain: (d: Download) => { saves.hide([d.id]); void followSave(bridge.saveAgain(d.id)); },
  };
}
export type Transfers = ReturnType<typeof useTransfers>;

/* ---------- On their way ---------- */

function Problems({ title, r2: { problems, failed }, open }: { title: string; r2: BucketFiles; open: boolean }) {
  if (!failed) return null;
  return (
    <details className="up-skipped small" open={open}>
      <summary>{title}</summary>
      <dl className="kv-list">{problems.map((p, i) => <div key={i}><dt className="mono break">{visible(p.name)}</dt><dd>{p.why}</dd></div>)}</dl>
      {failed > problems.length && <p className="muted">and {num(failed - problems.length)} more</p>}
    </details>
  );
}

function Row({ name, text, percent, label, r2, running, children, buttons }: { name: string; text: string; percent: number; label: string; r2: BucketFiles; running: boolean; children?: ReactNode; buttons: ReactNode }) {
  return (
    <div className="up-row r2-row">
      <div className="grow">
        <div className="row between small"><span className="truncate" title={name}>{name}</span><span className="up-state">{text}</span></div>
        <div className="upload" role="progressbar" aria-label={label} aria-valuenow={Math.round(percent)}><i style={{ width: `${percent}%` }} /></div>
        {running && r2.now && r2.files > 1 && <p className="small muted truncate">{visible(r2.now)}</p>}
        {children}
      </div>
      <div className="row">{buttons}</div>
    </div>
  );
}

/** The files of one bucket that are on their way, and what became of those that failed. */
export function TransferCards({ target: { name, jurisdiction }, transfers: { uploads, downloads, again, saveAgain } }: { target: BucketPlace; transfers: Transfers }) {
  const active = uploads.filter(isRunning);
  const hide = (label: string, onClick: () => void) => <IconButton label={label} title="Hide" onClick={onClick}><X size={16} /></IconButton>;
  return (
    <>
      {uploads.length > 0 && (
        <Card pad title={!active.length ? 'Upload finished with errors' : active.every((u) => u.state === 'paused') ? 'Upload paused' : 'Uploading'} actions={!active.length && hide('Hide the uploads', () => hideUploads(uploads.map((u) => u.id)))}>
          <div className="stack">
            {uploads.map((u) => (
              <Row
                key={u.id} name={u.name} r2={u.r2!} running={u.state === 'active' || u.state === 'waiting'} percent={share(u)} label={`Upload of ${u.name}`}
                text={u.state === 'error' ? 'Stopped' : u.state === 'done' ? `${count(u.r2!.done)} uploaded` : progressText(u)}
                buttons={isRunning(u) ? (
                  <>
                    {(u.state === 'active' || u.state === 'waiting') && <Button aria-label={`Pause the upload of ${u.name}`} onClick={() => bridge.pauseUpload(u.id)}><Pause size={14} /> Pause</Button>}
                    {u.state === 'paused' && <Button aria-label={`Continue the upload of ${u.name}`} onClick={() => bridge.resumeUpload(u.id)}><Play size={14} /> Continue</Button>}
                    <Button aria-label={`Cancel the upload of ${u.name}`} onClick={() => bridge.cancelUpload(u.id)}>Cancel</Button>
                  </>
                ) : u.again && <Button aria-label={`Try the upload of ${u.name} again`} onClick={() => again(u)}><RotateCw size={14} /> Try again</Button>}
              >
                {u.failure && <p className="form-error small">{failure(u, NEEDS)}</p>}
                {u.leftover && <p className="small muted">Parts of a file could not be deleted at Cloudflare. <button type="button" className="link" onClick={() => go('r2', name, jurisdiction, 'settings')}>Show unfinished uploads</button></p>}
                <Problems title={`${count(u.r2!.failed)} could not be uploaded`} r2={u.r2!} open={!isRunning(u)} />
              </Row>
            ))}
          </div>
        </Card>
      )}
      {downloads.length > 0 && (
        <Card pad title={downloads.some(downloading) ? 'Downloading' : 'Download finished with errors'} actions={!downloads.some(downloading) && hide('Hide the downloads', () => saves.hide(downloads.map((d) => d.id)))}>
          <div className="stack">
            {downloads.map((d) => (
              <Row
                key={d.id} name={`To ${d.folder}`} r2={d.r2} running={downloading(d)} percent={d.total ? Math.min(100, (d.saved / d.total) * 100) : 0} label={`Download to ${d.folder}`}
                text={downloadText(d)}
                buttons={downloading(d) ? <Button aria-label={`Cancel the download to ${d.folder}`} onClick={() => bridge.cancelDownload(d.id)}>Cancel</Button> : d.again && <Button aria-label={`Try the download to ${d.folder} again`} onClick={() => saveAgain(d)}><RotateCw size={14} /> Try again</Button>}
              >
                {d.failure && <p className="form-error small">{failure(d, READS)}</p>}
                <Problems title={`${count(d.r2.failed)} could not be saved as ${d.r2.failed === 1 ? 'it is' : 'they are'} in the bucket`} r2={d.r2} open={!downloading(d)} />
              </Row>
            ))}
          </div>
        </Card>
      )}
    </>
  );
}

/* ---------- Before they start ---------- */

const Refused = ({ title, problems }: { title: string; problems: string[] }) => <div className="error-box bare" role="alert"><CircleAlert size={17} /><div className="grow stack tight"><strong>{title}</strong>{problems.map((p) => <p key={p} className="small">{p}</p>)}</div></div>;
const Note = ({ children }: { children: ReactNode }) => <div className="note-box"><Info size={15} /><span className="break">{children}</span></div>;
const Warn = ({ children }: { children: ReactNode }) => <div className="r2-warn"><TriangleAlert size={15} /><span className="break">{children}</span></div>;
const More = ({ of }: { of: number }) => (of > MOST_SHOWN ? <p className="muted">and {num(of - MOST_SHOWN)} more</p> : null);

/** What the person has to know or decide before files are sent or saved. */
export function TransferQuestion({ target: { name }, prefix, host, transfers: { question, close, send, save } }: { target: BucketPlace; prefix: string; /** Where everybody can read the files. */ host?: string; transfers: Transfers }) {
  if (!question) return null;
  return 'up' in question ? <UploadQuestion key={question.up.id} plan={question.up} to={`${name}/${prefix}`} host={host} onClose={close} onSend={(existing) => send(question.up.id, existing)} />
    : <DownloadQuestion key={question.down.id} plan={question.down} onClose={close} onSave={() => save(question.down.id)} />;
}

function UploadQuestion({ plan, to, host, onClose, onSend }: { plan: BucketPlan; to: string; host?: string; onClose: () => void; onSend: (existing: 'replace' | 'keep') => void }) {
  const all = plan.replaces === plan.files;
  const [choice, setChoice] = useState<'keep' | 'replace'>('keep');
  // Files that nobody could look for can only be replaced or left alone as a whole.
  const existing = plan.unsure || all ? 'replace' : choice;
  const replacing = plan.replaces > 0 && existing === 'replace', sending = sends(plan, existing);
  const action = plan.unsure ? 'Upload and replace' : all ? `Replace ${count(sending)}` : `Upload ${count(sending)}`;
  return (
    <Dialog
      title="Upload to this bucket" onClose={onClose} onSubmit={() => { if (!plan.problems.length) onSend(existing); }}
      footer={<><Button onClick={onClose}>{plan.problems.length ? 'Close' : 'Cancel'}</Button>{!plan.problems.length && <Button type="submit" kind={replacing || plan.unsure ? 'danger' : 'primary'}>{action}</Button>}</>}
    >
      <div className="row"><UploadIcon size={18} className="up-icon" /><div className="grow"><b>{count(plan.files)}, {bytes(plan.bytes)}</b><div className="small muted break">to <span className="mono">{visible(to)}</span></div></div></div>
      {plan.problems.length > 0 && <Refused title="This cannot be uploaded" problems={plan.problems} />}
      {plan.entries.length > 0 && (
        <div className="inset up-files" tabIndex={0} role="group" aria-label="What will be uploaded">
          {plan.entries.slice(0, MOST_SHOWN).map((e) => <div key={e.name}>{e.files === undefined ? <FileText size={13} /> : <Folder size={13} />}<span className="truncate mono" title={e.name}>{e.name}</span><span className="muted">{e.files !== undefined && `${count(e.files)}, `}{bytes(e.bytes)}</span></div>)}
          <More of={plan.entries.length} />
        </div>
      )}
      {plan.unsure && <Warn>This bucket has too many files to look at all of them first. Files with the same names are replaced, and that cannot be undone.</Warn>}
      {plan.replaces > 0 && !plan.unsure && (
        <>
          <p>{all ? (plan.files === 1 ? 'A file with this name is in the bucket already.' : 'Files with these names are in the bucket already.') : `${num(plan.replaces)} of them ${plan.replaces === 1 ? 'is' : 'are'} in the bucket already.`}{all && ' Replacing cannot be undone.'}</p>
          {!all && <Segmented label="Files that are in the bucket already" value={choice} onChange={setChoice} options={[['keep', 'Leave them as they are'], ['replace', 'Replace them']]} />}
          {!all && replacing && <p className="small muted">Replacing cannot be undone.</p>}
        </>
      )}
      {plan.existing.length > 0 && (
        <details className="up-skipped small">
          <summary>{plan.unsure ? 'Files that were found in the bucket' : 'Show which'}</summary>
          <div className="r2-names mono">{plan.existing.map((n) => <div key={n} className="break">{visible(n)}</div>)}</div>
          {plan.replaces > plan.existing.length && <p className="muted">and {num(plan.replaces - plan.existing.length)} more</p>}
        </details>
      )}
      {host && !plan.problems.length && <Note>This bucket is public. Everybody who knows the address of a file can open it.</Note>}
      {plan.notes.map((note) => <Note key={note}>{note}</Note>)}
      {plan.skipped.length > 0 && (
        <details className="up-skipped small" open={plan.problems.length > 0}>
          <summary>{plan.skipped.length === 1 ? '1 item is' : `${num(plan.skipped.length)} items are`} left out</summary>
          <dl className="kv-list">{plan.skipped.slice(0, MOST_SHOWN).map((s) => <div key={s.path}><dt className="mono break">{s.path}</dt><dd>{s.why}</dd></div>)}</dl>
          <More of={plan.skipped.length} />
        </details>
      )}
    </Dialog>
  );
}

function DownloadQuestion({ plan, onClose, onSave }: { plan: DownloadPlan; onClose: () => void; onSave: () => void }) {
  const refused = plan.problems.length > 0;
  return (
    <Dialog
      title="Download from this bucket" onClose={onClose} onSubmit={() => { if (!refused) onSave(); }}
      footer={<><Button onClick={onClose}>{refused ? 'Close' : 'Cancel'}</Button>{!refused && <Button type="submit" kind="primary">{plan.files ? `Download ${count(plan.files)}` : 'Make the folders'}</Button>}</>}
    >
      <div className="row"><HardDrive size={18} className="up-icon" /><div className="grow"><b>{count(plan.files)}, {bytes(plan.bytes)}</b><div className="small muted break">to <span className="mono">{plan.folder}</span></div></div></div>
      {refused && <Refused title="This cannot be downloaded" problems={plan.problems} />}
      {!refused && tooSmall(plan) && <Warn>There are only {bytes(plan.free)} free on this drive. The download stops when it is full.</Warn>}
      {plan.notes.map((note) => <Note key={note}>{note}</Note>)}
      {!refused && <p className="small muted">Files that are in this folder already stay as they are.</p>}
      {plan.renamed > 0 && (
        <details className="up-skipped small">
          <summary>{plan.renamed === 1 ? '1 name' : `${num(plan.renamed)} names`} will be different here</summary>
          <p className="muted">Windows does not allow the name, or it is taken.</p>
          <dl className="kv-list">{plan.names.map((n) => <div key={n.from}><dt className="mono break">{visible(n.from)}</dt><dd className="mono break">{n.to}</dd></div>)}</dl>
          {plan.renamed > plan.names.length && <p className="muted">and {num(plan.renamed - plan.names.length)} more</p>}
        </details>
      )}
    </Dialog>
  );
}

/* ---------- Dropped files ---------- */

const holdsFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files');

/** Takes files that are dropped on the window, and shows where they would go. */
export function DropZone({ to, onDrop, children }: { to: string; onDrop: (files: File[]) => void; children: ReactNode }) {
  const [over, setOver] = useState(false);
  const drop = useRef(onDrop);
  drop.current = onDrop;
  useEffect(() => {
    const free = () => !document.querySelector('dialog[open]');
    const drag = (e: DragEvent) => {
      if (!holdsFiles(e)) return;
      e.preventDefault();
      e.dataTransfer!.dropEffect = free() ? 'copy' : 'none';
      setOver(free());
    };
    // Only on the way out of the window there is nothing that the pointer goes to.
    const leave = (e: DragEvent) => { if (!e.relatedTarget) setOver(false); };
    const end = (e: DragEvent) => {
      if (!holdsFiles(e)) return;
      e.preventDefault();
      setOver(false);
      const files = [...e.dataTransfer!.files];
      if (files.length && free()) drop.current(files);
    };
    const on = { dragenter: drag, dragover: drag, dragleave: leave, drop: end };
    for (const [name, listener] of Object.entries(on)) window.addEventListener(name, listener as EventListener);
    return () => { for (const [name, listener] of Object.entries(on)) window.removeEventListener(name, listener as EventListener); };
  }, []);
  return (
    <div className="r2-drop">
      {children}
      {over && <div className="r2-drop-hint" role="status"><UploadIcon size={22} /><b>Drop files or folders here</b><span className="break">They go to <span className="mono">{visible(to)}</span></span></div>}
    </div>
  );
}

/* ---------- What was left behind ---------- */

/** Parts of large files that never became a file. */
export function UnfinishedUploads({ target: { name, jurisdiction } }: { target: BucketPlace }) {
  const account = useAccount();
  const client = useQueryClient();
  const place = { accountId: account.id, bucket: name, jurisdiction };
  const [asked, setAsked] = useState(false);
  const key = unfinished(account.id, place);
  const query = useApi(key, () => answer(bridge.unfinishedInR2(place)), { enabled: asked });
  const clear = useAction(async (list: UnfinishedUpload[]) => {
    try {
      for (const { key: file, uploadId } of list) await answer(bridge.clearUnfinished(place, { key: file, uploadId }));
    } finally {
      await client.invalidateQueries({ queryKey: key });
    }
  }, { success: (list) => (list.length === 1 ? 'Unfinished upload deleted' : `${num(list.length)} unfinished uploads deleted`), needs: NEEDS });
  const askClear = async (list: UnfinishedUpload[]) => {
    if (await ask({
      title: list.length === 1 ? 'Delete this unfinished upload?' : `Delete ${num(list.length)} unfinished uploads?`,
      body: <>{list.length === 1 && <p className="mono break">{visible(list[0].key)}</p>}<p style={{ marginTop: list.length === 1 ? 8 : 0 }}>The parts that have arrived are deleted. If another program is still sending {list.length === 1 ? 'this file' : 'one of these files'}, its upload fails.</p></>,
      action: 'Delete',
    })) clear.mutate(list);
  };
  const left = query.data?.list.filter((u) => !u.running) ?? [];
  const reachable = jurisdiction !== 'fedramp-high';
  return (
    <Card title="Unfinished uploads" actions={reachable && (
      <>
        {left.length > 1 && <Button kind="danger" busy={clear.isPending} onClick={() => askClear(left)}>Delete all</Button>}
        <Button busy={query.isFetching && !clear.isPending} onClick={() => (asked ? void query.refetch() : setAsked(true))}>{asked ? 'Look again' : 'Look for them'}</Button>
      </>
    )}>
      {!asked ? <p className="muted s-none">{reachable ? 'If the upload of a large file breaks off, its parts can stay in the bucket. They cost storage, but no list of files shows them. Cloudflare deletes them after 7 days, unless a lifecycle rule says something else.' : 'Cloudflare names no address where the app could look for them in a FedRAMP High bucket.'}</p> : (
        <Async query={query} rows={2} needs={READS}>
          {({ list, more }) => !list.length ? <p className="muted s-none">There are no unfinished uploads in this bucket.</p> : (
            <>
              <div className="table-wrap"><table>
                <thead><tr><th>File</th><th>Started</th><th><span className="sr">Actions</span></th></tr></thead>
                <tbody>{list.map((u) => (
                  <tr key={u.uploadId}>
                    <td><div className="cell mono" title={visible(u.key)}>{visible(u.key)}</div></td>
                    <td className="muted" title={dateTime(u.started)}>{ago(u.started)}</td>
                    <td className="end">{u.running ? <span className="muted small">This app is sending it</span> : <IconButton label={`Delete the unfinished upload of ${u.key}`} title="Delete" danger disabled={clear.isPending} onClick={() => askClear([u])}><Trash2 size={14} /></IconButton>}</td>
                  </tr>
                ))}</tbody>
              </table></div>
              {more && <div className="table-foot"><span>There are more than these. Delete some, then look again.</span></div>}
            </>
          )}
        </Async>
      )}
    </Card>
  );
}
