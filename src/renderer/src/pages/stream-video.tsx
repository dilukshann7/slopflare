import { CalendarClock, Captions, Download, ExternalLink, Link2, LockOpen, Lock, Music, Pencil, Play, Plus, Scissors, Trash2, TriangleAlert, Upload, Video as VideoIcon } from 'lucide-react';
import { useState, type CSSProperties } from 'react';
import { useAccount } from '../lib/account';
import { bridge, call, enc, get, saveAs, useAction, useApi } from '../lib/api';
import { fresh, useOpened } from '../lib/careful';
import { ago, bytes, dash, dateTime, num } from '../lib/format';
import { leave } from '../lib/leave';
import { go } from '../lib/route';
import {
  addressesOf, changedOrigins, clipProblem, dayOf, deletionProblem, deletionTime, firstDeletion, downloadName, embedCode, helpFor, hostOf, languageName, languageProblem, length, moves, nameOf, originsProblem, plays, progress, secondsOf, shareBody, shareDraft, shareProblem, SPOKEN, stillOf,
  tokenBody, TOKEN_TIMES, vttProblem, withName, type Caption, type FileState, type Video,
} from '../lib/stream';
import { DateInput } from '../ui/date-input';
import { RangePicker, useRange } from '../ui/figures';
import { FileInput } from '../ui/file-input';
import { ask, Async, Badge, Button, Card, CopyButton, Empty, Field, IconButton, Page, Tabs } from '../ui/kit';
import { SuggestInput } from '../ui/suggest-input';
import { usePolling } from './compute-parts';
import { Code, EditDialog, Line, Setting, Still, Toggle, webPicture } from './media-parts';
import { Web } from './moving-parts';
import type { ItemProps } from './registry';
import { LIVE, openVideo, PAGE, STREAM, useDeleteVideo, VideoBadge, videosKey, VideoStill, VIDEOS } from './stream';
import { VideoFigures } from './stream-analytics';

type Tab = 'overview' | 'files' | 'metrics' | 'settings';
const TABS: [Tab, string][] = [['overview', 'Overview'], ['files', 'Captions and downloads'], ['metrics', 'Metrics'], ['settings', 'Settings']];
interface Props { video: Video; path: string }

export function VideoPage({ id, tab: at }: ItemProps) {
  const account = useAccount(), path = `/accounts/${account.id}/stream/${enc(id)}`;
  const query = useApi(['stream-video', account.id, id], () => get<Video>(path));
  // Its state changes by itself until it is ready.
  usePolling(`stream-video/${id}`, moves(query.data), 5000, query.refetch);
  const video = query.data, tab = TABS.find(([t]) => t === at)?.[0] ?? 'overview', [range, setRange] = useRange('stream', '7d');
  return (
    <Page
      title={video ? nameOf(video) : '\u00a0'} back={{ label: 'Stream', onClick: () => go(PAGE, VIDEOS) }} part={TABS.find(([t]) => t === at)?.[1]}
      sub={video && <span className="row"><VideoBadge video={video} /><span className="row" style={{ gap: 2 }}><span className="mono">{id}</span> <CopyButton text={id} label="Copy ID" /></span></span>}
      actions={tab === 'metrics' ? <RangePicker value={range} onChange={setRange} /> : plays(video) && !video!.requireSignedURLs && <Button kind="primary" onClick={() => bridge.openExternal(video!.preview!)}><Play size={14} /> Play in the browser</Button>}
    >
      <Tabs value={tab} onChange={(t) => openVideo(id, t)} tabs={TABS} />
      {tab === 'metrics' ? <VideoFigures range={range} id={id} live={video?.status?.state === 'live-inprogress'} /> : (
        <Async query={query} bare needs={STREAM} rows={8}>{(v) => tab === 'files' ? <Files video={v} path={path} /> : tab === 'settings' ? <Settings video={v} path={path} /> : <Overview video={v} path={path} />}</Async>
      )}
    </Page>
  );
}

/* ---------- Overview ---------- */

function Overview({ video: v, path }: Props) {
  const host = hostOf(v), state = v.status?.state, part = progress(v), { width = 0, height = 0 } = v.input ?? {}, toSettings = () => openVideo(v.uid, 'settings');
  return (
    <div className="stack">
      {state === 'error' && <div className="note-box md-bad" role="alert"><TriangleAlert size={16} /><div><b>{v.status?.errorReasonText || 'Cloudflare could not process this video.'}</b> {helpFor(v.status?.errorReasonCode)} {v.status?.errorReasonCode && <span className="mono small">{v.status.errorReasonCode}</span>}</div></div>}
      {(state === 'inprogress' || state === 'queued' || state === 'downloading') && (
        <section className="card md-working" role="status">
          <div className="row between"><span>{state === 'inprogress' ? 'Cloudflare is processing this video' : state === 'queued' ? 'This video waits to be processed' : 'Cloudflare is downloading this video'}</span>{part !== null && state === 'inprogress' && <span className="muted">{Math.round(part)}%</span>}</div>
          {part !== null && state === 'inprogress' && <div className="upload" role="progressbar" aria-label="Processing" aria-valuenow={Math.round(part)}><i style={{ width: `${part}%` }} /></div>}
          <span className="small muted">You can leave this page. It goes on without you.</span>
        </section>
      )}
      <div className="md-lead">
        <section className="card md-poster"><VideoStill video={v} height={540} className="md-wide md-whole">{plays(v) && !v.requireSignedURLs && <button type="button" className="md-play" aria-label="Play in the browser" onClick={() => bridge.openExternal(v.preview!)}><Play size={24} /></button>}</VideoStill></section>
        <Card title="About this video" actions={<Button onClick={toSettings}><Pencil size={14} /> Change</Button>}>
          <dl className="kv-list md-facts">
            <dt>Length</dt><dd>{length(v.duration)}</dd>
            <dt>Picture</dt><dd>{width > 0 && height > 0 ? `${width} \u00d7 ${height}` : dash}</dd>
            <dt>Size of the file</dt><dd>{v.size ? bytes(v.size) : dash}</dd>
            <dt>Added</dt><dd title={dateTime(v.created)}>{ago(v.created)}</dd>
            <dt>Who can watch</dt><dd>{v.requireSignedURLs ? 'Only people with a signed link' : 'Everybody with the address'}{v.allowedOrigins?.length ? `, on ${v.allowedOrigins.join(', ')}` : ''}</dd>
            {v.creator && <><dt>Creator</dt><dd>{v.creator}</dd></>}
            {v.scheduledDeletion && <><dt>Is deleted</dt><dd>{dateTime(v.scheduledDeletion)}</dd></>}
            {v.liveInput && <><dt>Recorded from</dt><dd><button type="button" className="link go" onClick={() => go(PAGE, LIVE, v.liveInput!)}>its live input</button></dd></>}
            {v.clippedFrom && <><dt>Cut out of</dt><dd><button type="button" className="link go" onClick={() => openVideo(v.clippedFrom!)}>another video</button></dd></>}
            {v.watermark?.name && <><dt>Watermark</dt><dd>{v.watermark.name}</dd></>}
          </dl>
        </Card>
      </div>
      {host && state !== 'error' && (v.requireSignedURLs ? <PrivateLink video={v} path={path} host={host} /> : <Share video={v} host={host} id={v.uid} />)}
    </div>
  );
}

/** Addresses and code to show a video elsewhere. `id` can be a token in place of the ID. */
export function Share({ video, host, id, secret, live }: { video?: Video; host: string; id: string; secret?: boolean; /** A stream has no end after which it could start again. */ live?: boolean }) {
  const [fluid, setFluid] = useState(true), [autoplay, setAutoplay] = useState(false), [loop, setLoop] = useState(false), at = addressesOf(host, id);
  const option = (label: string, on: boolean, set: (on: boolean) => void) => <label className="row small"><input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} /> {label}</label>;
  return (
    <>
      <Card title="Show it on your website">
        <div className="md-embed">
          <div className="row wrap">{option('Fits the width of the page', fluid, setFluid)}{option('Starts by itself, without sound', autoplay, setAutoplay)}{!live && option('Starts again at the end', loop, setLoop)}</div>
          <Code label="Code for your website" text={embedCode(host, id, { fluid, autoplay, loop, ...video?.input })} />
        </div>
      </Card>
      <Card title="Addresses">
        <div className="md-lines">
          <Line label="Page with the player" value={at.watch} open secret={secret} />
          <Line label="HLS, for your own player" value={video?.playback?.hls && !secret ? video.playback.hls : at.hls} secret={secret} />
          <Line label="DASH, for your own player" value={video?.playback?.dash && !secret ? video.playback.dash : at.dash} secret={secret} />
          <Line label="Still picture" value={at.picture} open secret={secret} />
        </div>
      </Card>
    </>
  );
}

function PrivateLink({ video: v, path, host }: Props & { host: string }) {
  const [hours, setHours] = useState('1'), [downloads, setDownloads] = useState(false), [made, setMade] = useState<{ token: string; until: number } | null>(null);
  const make = useAction(async () => {
    const body = tokenBody(Number(hours), downloads), { result } = await call<{ token: string }>({ method: 'POST', path: `${path}/token`, body });
    setMade({ token: result!.token, until: body.exp * 1000 });
  }, { success: 'Link made', needs: STREAM });
  return (
    <>
      <Card title="Link for this private video">
        <div className="md-embed">
          <p className="muted small">Everybody who has the link can watch the video until it ends. A link cannot be taken back. For a website with many visitors, sign the links yourself with a <button type="button" className="link go" onClick={() => go(PAGE, 'settings')}>signing key</button>.</p>
          <div className="row wrap md-make">
            <Field label="Works for"><select value={hours} onChange={(e) => setHours(e.target.value)}>{TOKEN_TIMES.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></Field>
            <label className="row small"><input type="checkbox" checked={downloads} onChange={(e) => setDownloads(e.target.checked)} /> The files under Downloads may be saved with it</label>
            <Button kind="primary" busy={make.isPending} onClick={() => make.mutate()}>{!make.isPending && <Link2 size={14} />} {made ? 'Make a new link' : 'Make link'}</Button>
          </div>
          {made && <p className="small" role="status">This link works until {dateTime(made.until)}. Slopflare forgets it when you leave this page.</p>}
          {made && v.thumbnail && <Still id={['private', v.uid, made.until]} load={() => webPicture(stillOf(`${host}/${made.token}/thumbnails/thumbnail.jpg`, 270))} icon={Lock} alt="Still picture of the video" className="md-small" />}
        </div>
      </Card>
      {made && <Share key={made.token} host={host} id={made.token} secret />}
    </>
  );
}

/* ---------- Captions and downloads ---------- */

const CAPTION: Record<string, string> = { ready: 'Ready', inprogress: 'Being written', error: 'Failed' };

function Files({ video: v, path }: Props) {
  const ready = v.readyToStream === true;
  return (
    <div className="stack">
      <CaptionList video={v} path={path} ready={ready} />
      <Downloads video={v} path={path} ready={ready} />
    </div>
  );
}

function CaptionList({ video: v, path, ready }: Props & { ready: boolean }) {
  const account = useAccount(), key = ['stream-captions', account.id, v.uid], [open, setOpen] = useState<'file' | 'write' | null>(null);
  const query = useApi(key, async () => (await get<Caption[]>(`${path}/captions`)) ?? []), list = query.data ?? [];
  usePolling(`stream-captions/${v.uid}`, list.some((c) => c.status === 'inprogress'), 5000, query.refetch);
  const remove = useAction((c: Caption) => call({ method: 'DELETE', path: `${path}/captions/${enc(c.language)}` }), { success: 'Captions deleted', refresh: [key], needs: STREAM });
  const buttons = <><Button disabled={!ready} title={ready ? undefined : 'The video has to be ready first'} onClick={() => setOpen('write')}><Captions size={14} /> Write them with AI</Button><Button kind="primary" onClick={() => setOpen('file')}><Upload size={14} /> Upload a file</Button></>;
  return (
    <Card title="Captions" actions={list.length > 0 && buttons}>
      <Async query={query} needs={STREAM} rows={3}>
        {() => !list.length ? <Empty title="No captions yet" action={<div className="row">{buttons}</div>}>Captions show in the player what is said. Upload a WebVTT file, or let Cloudflare listen to the video and write them.</Empty> : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Language</th><th>State</th><th>Made by</th><th><span className="sr">Actions</span></th></tr></thead>
              <tbody>
                {list.map((c) => (
                  <tr key={c.language}>
                    <td>{languageName(c.language)} <span className="faint mono small">{c.language}</span></td>
                    <td><Badge status={c.status ?? 'ready'} label={CAPTION[c.status ?? 'ready']} /></td>
                    <td>{c.generated ? 'Cloudflare, with AI' : 'You'}</td>
                    <td className="end">
                      {(c.status ?? 'ready') === 'ready' && <IconButton label={`Save the captions in ${languageName(c.language)}`} onClick={() => saveAs({ path: `${path}/captions/${enc(c.language)}/vtt` }, `${downloadName(nameOf(v))}.${c.language}.vtt`, STREAM)}><Download size={15} /></IconButton>}
                      <IconButton label={`Delete the captions in ${languageName(c.language)}`} danger disabled={remove.isPending} onClick={async () => { if (await ask({ title: `Delete the captions in ${languageName(c.language)}?`, body: 'Viewers no longer see them. To keep a copy, save them first.', action: 'Delete captions' })) remove.mutate(c); }}><Trash2 size={15} /></IconButton>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Async>
      {open === 'file' && <CaptionFile path={path} taken={list} refresh={[key]} onClose={() => setOpen(null)} />}
      {open === 'write' && <CaptionWrite path={path} taken={list} refresh={[key]} onClose={() => setOpen(null)} />}
    </Card>
  );
}

interface CaptionProps { path: string; taken: Caption[]; refresh: unknown[][]; onClose: () => void }

const LANGUAGES = ['ar', 'zh', 'hi', 'id', 'sv', 'ta', 'tr', 'uk', 'vi', ...SPOKEN].sort().map((code): [string, string] => [code, languageName(code)]);

function CaptionFile({ path, taken, refresh, onClose }: CaptionProps) {
  const [language, setLanguage] = useState('en'), [file, setFile] = useState<{ text: string; size: number } | null>(null), code = language.trim(), old = taken.some((c) => c.language === code);
  return (
    <EditDialog
      title="Upload captions" action="Upload" needs={STREAM} success="Captions uploaded" refresh={refresh} onClose={onClose}
      problem={() => languageProblem(code) ?? (file ? vttProblem(file.text, file.size) : 'Choose a file.')} body={() => file!.text}
      sure={old ? () => ask({ title: `Replace the captions in ${languageName(code)}?`, body: 'This video has captions in this language already. The new file takes their place.', action: 'Replace captions' }) : undefined}
      save={(text) => call({ method: 'PUT', path: `${path}/captions/${enc(code)}`, files: [{ name: 'file', type: 'text/vtt', text }] })}
    >
      <Field label="File" hint="WebVTT, up to 10 MB. Its name ends with .vtt."><FileInput accept=".vtt,text/vtt" onChange={async (e) => { const picked = e.target.files?.[0]; setFile(picked ? { text: await picked.text(), size: picked.size } : null); }} /></Field>
      <Field label="Code of the language" hint={languageProblem(code) ? 'For example en, de or pt-BR.' : `${languageName(code)}. The player shows this name to viewers.`}><SuggestInput value={language} options={LANGUAGES} spellCheck={false} onChange={(e) => setLanguage(e.target.value)} /></Field>
    </EditDialog>
  );
}

function CaptionWrite({ path, taken, refresh, onClose }: CaptionProps) {
  const [language, setLanguage] = useState('en');
  // A video can have one language written by Cloudflare, and every language only once. One that failed is just tried again.
  const gone = taken.filter((c) => (c.generated || c.language === language) && c.status !== 'error'), names = gone.map((c) => languageName(c.language)).join(' and ');
  return (
    <EditDialog
      title="Write captions with AI" action="Write captions" needs={STREAM} success="Cloudflare is writing the captions" refresh={refresh} onClose={onClose}
      problem={() => null} body={() => language}
      sure={gone.length ? () => ask({ title: `Replace the captions in ${names}?`, body: 'Cloudflare writes only one language for each video, so these captions are deleted first. Save them if you still need them.', action: 'Replace captions' }) : undefined}
      save={async (code) => {
        for (const c of gone) await call({ method: 'DELETE', path: `${path}/captions/${enc(c.language)}` });
        await call({ method: 'POST', path: `${path}/captions/${enc(code)}/generate` });
      }}
    >
      <Field label="Which language is spoken in the video?" hint="Cloudflare writes down what it hears. It does not translate."><select value={language} onChange={(e) => setLanguage(e.target.value)}>{SPOKEN.map((l) => <option key={l} value={l}>{languageName(l)}</option>)}</select></Field>
      <p className="muted small">This takes a few minutes for a long video. Read the captions before you rely on them. For other languages, upload a file.</p>
    </EditDialog>
  );
}

const FILES = [['default', 'Video', 'MP4, with the best quality that Cloudflare has', VideoIcon], ['audio', 'Only the sound', 'M4A, for example for a podcast', Music]] as const;

function Downloads({ video: v, path, ready }: Props & { ready: boolean }) {
  const account = useAccount(), key = ['stream-downloads', account.id, v.uid];
  const query = useApi(key, async () => (await get<Partial<Record<'default' | 'audio', FileState>>>(`${path}/downloads`)) ?? {}, { enabled: ready });
  usePolling(`stream-downloads/${v.uid}`, ready && Object.values(query.data ?? {}).some((f) => f?.status === 'inprogress'), 4000, query.refetch);
  const make = useAction((kind: string) => call({ method: 'POST', path: `${path}/downloads/${kind}` }), { success: 'Cloudflare is making the file', refresh: [key], needs: STREAM });
  const remove = useAction((kind: string) => call({ method: 'DELETE', path: `${path}/downloads/${kind}` }), { success: 'File removed', refresh: [key], needs: STREAM });
  if (!ready) return <Card title="Downloads"><p className="muted md-text">Files can be made as soon as the video is ready.</p></Card>;
  return (
    <Card title="Downloads">
      <p className="muted small md-text">Cloudflare can make a file out of this video. {v.requireSignedURLs ? 'Because the video is private, a file can only be saved with a signed link.' : 'Everybody who knows its address can save it.'} Every download counts like watching the whole video, {'$'}1 for 1,000 minutes.</p>
      <Async query={query} needs={STREAM} rows={2}>
        {(files) => FILES.map(([kind, title, text, Icon]) => {
          const file = files[kind], url = file?.url && withName(file.url, nameOf(v));
          return (
            <div className="setting" key={kind}>
              <span className="chip-icon"><Icon size={15} /></span>
              <div className="grow">
                <h3>{title}</h3>
                <p>{!file ? text : file.status === 'ready' ? <span className="mono small break">{file.url}</span> : file.status === 'error' ? 'Cloudflare could not make this file. Remove it and try again.' : `Being made, ${num(Math.round(file.percentComplete ?? 0))}%`}</p>
              </div>
              {!file && <Button busy={make.isPending && make.variables === kind} disabled={make.isPending} onClick={() => make.mutate(kind)} aria-label={`Make file: ${title}`}><Plus size={14} /> Make file</Button>}
              {file?.status === 'ready' && url && <><CopyButton text={url} label={`Copy address: ${title}`} />{!v.requireSignedURLs && <Button onClick={() => bridge.openExternal(url)} aria-label={`Download in the browser: ${title}`}><ExternalLink size={14} /> Download</Button>}</>}
              {file && file.status !== 'inprogress' && <IconButton label={`Remove file: ${title}`} danger disabled={remove.isPending} onClick={async () => { if (await ask({ title: 'Remove this file?', body: 'Its address stops working. The video itself stays, and you can make the file again.', action: 'Remove file' })) remove.mutate(kind); }}><Trash2 size={15} /></IconButton>}
            </div>
          );
        })}
      </Async>
    </Card>
  );
}

/* ---------- Settings ---------- */

type Part = 'name' | 'access' | 'still' | 'page' | 'deletion' | 'clip' | null;
interface Edit extends Props { refresh: unknown[][]; onClose: () => void }

function Settings({ video: v, path }: Props) {
  const account = useAccount(), [open, setOpen] = useState<Part>(null);
  const refresh = [['stream-video', account.id, v.uid], videosKey(account.id)], edit: Edit = { video: v, path, refresh, onClose: () => setOpen(null) };
  const remove = useDeleteVideo(() => leave([PAGE, VIDEOS, v.uid], PAGE, VIDEOS)), keep = useAction(() => call({ method: 'POST', path, body: { scheduledDeletion: null } }), { success: 'This video stays', refresh, needs: STREAM });
  const change = (part: Part, label: string) => <Button onClick={() => setOpen(part)}><Pencil size={14} /> {label}</Button>, shared = v.publicDetails, live = v.status?.state === 'live-inprogress';
  return (
    <div className="stack">
      <Card>
        <Setting title="Name" action={change('name', 'Change name')}>{nameOf(v)}{v.creator && <>, by {v.creator}</>}</Setting>
        <Setting title="Who can watch" action={change('access', 'Change access')}>{v.requireSignedURLs ? <><Lock size={13} /> Private. Only a signed link plays it.</> : <><LockOpen size={13} /> Everybody who knows the address.</>} {v.allowedOrigins?.length ? `Only on ${v.allowedOrigins.join(', ')}.` : 'On every website.'}</Setting>
        <Setting title="Still picture" action={v.readyToStream && !!v.duration && v.duration > 0 && change('still', 'Choose moment')}>{v.thumbnailTimestampPct && v.duration && v.duration > 0 ? `Taken at ${length(v.thumbnailTimestampPct * v.duration)}.` : 'The first frame.'} Players show it before the video starts.</Setting>
        <Setting title="Page with the player" action={change('page', 'Change page')}>{shared?.title || shared?.share_link || shared?.channel_link || shared?.logo ? [shared.title, shared.share_link, shared.channel_link, shared.logo && 'with a logo'].filter(Boolean).join(', ') : 'Without a title, a logo or links.'}</Setting>
      </Card>
      <Card>
        <Setting title="Delete on a day" action={<span className="row">{v.scheduledDeletion && <Button busy={keep.isPending} onClick={() => keep.mutate()}>Keep it</Button>}{change('deletion', v.scheduledDeletion ? 'Change day' : 'Choose day')}</span>}>{v.scheduledDeletion ? <>Cloudflare deletes this video on {dateTime(v.scheduledDeletion)}.</> : 'This video stays until you delete it.'}</Setting>
        {v.readyToStream && !live && <Setting title="Cut out a part" action={<Button onClick={() => setOpen('clip')}><Scissors size={14} /> Cut out</Button>}>Makes a new video from a part of this one. This one stays as it is.</Setting>}
        <Setting title="Delete this video" action={<Button kind="danger" busy={remove.busy} onClick={() => remove.start(v)}><Trash2 size={14} /> Delete video</Button>}>It is gone for good, with its captions and downloads.</Setting>
      </Card>
      <p className="small muted">Changed {ago(v.modified)}. Players can show the old settings for a few minutes.</p>
      {open === 'name' && <NameDialog {...edit} />}
      {open === 'access' && <AccessDialog {...edit} />}
      {open === 'still' && <StillDialog {...edit} />}
      {open === 'page' && <PageDialog {...edit} />}
      {open === 'deletion' && <DeletionDialog {...edit} />}
      {open === 'clip' && <ClipDialog {...edit} />}
    </div>
  );
}
/** Cloudflare replaces each property as a whole, also everything that other programs keep in `meta`. */
const saveTo = (path: string, seen: Video) => async (body: Record<string, unknown>) => { await fresh(path, seen, body, 'video'); await call({ method: 'POST', path, body }); };

function NameDialog({ video, path, refresh, onClose }: Edit) {
  const v = useOpened(video), [name, setName] = useState(String(v.meta?.name ?? '')), [creator, setCreator] = useState(v.creator ?? '');
  return (
    <EditDialog
      title="Change name" action="Save name" needs={STREAM} success="Name saved" refresh={refresh} onClose={onClose} save={saveTo(path, v)}
      problem={() => null} body={() => { const b = { ...(name.trim() !== String(v.meta?.name ?? '') && { meta: { ...v.meta, name: name.trim() } }), ...(creator.trim() !== (v.creator ?? '') && { creator: creator.trim() }) }; return Object.keys(b).length ? b as Record<string, unknown> : null; }}
    >
      <Field label="Name" hint="Viewers see it in the player, if the page with the player has no title of its own."><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="Creator (optional)" hint="An ID of your own, up to 64 characters, for example of the person who uploaded it. The figures can be split by it."><input value={creator} maxLength={64} spellCheck={false} onChange={(e) => setCreator(e.target.value)} /></Field>
    </EditDialog>
  );
}

function AccessDialog({ video, path, refresh, onClose }: Edit) {
  const v = useOpened(video), [isPrivate, setPrivate] = useState(!!v.requireSignedURLs), [origins, setOrigins] = useState((v.allowedOrigins ?? []).join('\n'));
  return (
    <EditDialog
      title="Who can watch" action="Save access" needs={STREAM} success="Access saved" refresh={refresh} onClose={onClose} save={saveTo(path, v)} problem={() => originsProblem(origins)}
      body={() => { const list = changedOrigins(origins, v.allowedOrigins), b = { ...(isPrivate !== !!v.requireSignedURLs && { requireSignedURLs: isPrivate }), ...(list && { allowedOrigins: list }) }; return Object.keys(b).length ? b as Record<string, unknown> : null; }}
      sure={async (b) => b.requireSignedURLs === undefined || ask(b.requireSignedURLs ? { title: 'Make this video private?', body: 'It stops playing on every website and page that uses its plain address. Only signed links play it from then on.', action: 'Make private' } : { title: 'Let everybody watch?', body: 'Everybody who knows the address can play this video, without a signed link.', action: 'Make public' })}
    >
      <Toggle label="Private" text="Only signed links play the video." checked={isPrivate} onChange={setPrivate} />
      <Field label="Websites that may show it (optional)" hint="One per line, such as example.com or *.example.com. Leave it empty to allow every website."><textarea rows={3} value={origins} spellCheck={false} onChange={(e) => setOrigins(e.target.value)} /></Field>
    </EditDialog>
  );
}

function StillDialog({ video, path, refresh, onClose }: Edit) {
  const v = useOpened(video), total = v.duration!, [part, setPart] = useState(v.thumbnailTimestampPct ?? 0), second = Math.min(total, part * total), shown = Math.round(second);
  return (
    <EditDialog title="Choose the still picture" action="Use this moment" needs={STREAM} success="Still picture saved" refresh={refresh} onClose={onClose} save={saveTo(path, v)} problem={() => null} body={() => (part === (v.thumbnailTimestampPct ?? 0) ? null : { thumbnailTimestampPct: Number(part.toFixed(6)) })}>
      <Still key={shown} id={['moment', v.uid, shown]} load={v.thumbnail && !v.requireSignedURLs ? () => webPicture(stillOf(v.thumbnail!, 360, shown)) : undefined} icon={v.requireSignedURLs ? Lock : VideoIcon} alt={`The video at ${length(second)}`} className="md-wide" />
      <Field label={`Moment: ${part ? length(second) : '0:00'}`} hint={`The video is ${length(total)} long.`}><input type="range" style={{ '--at': `${part * 100}%` } as CSSProperties} min={0} max={1} step={Math.max(0.0001, 0.5 / total)} value={part} aria-valuetext={part ? length(second) : 'the start'} onChange={(e) => setPart(Number(e.target.value))} /></Field>
      {v.thumbnail && !v.requireSignedURLs && <p className="small"><Web to={stillOf(v.thumbnail, 720, shown)}>Look at this moment in the browser</Web></p>}
    </EditDialog>
  );
}

function PageDialog({ video, path, refresh, onClose }: Edit) {
  const v = useOpened(video), [d, setDraft] = useState(() => shareDraft(v.publicDetails)), set = (key: keyof typeof d) => (e: { target: { value: string } }) => setDraft({ ...d, [key]: e.target.value });
  return (
    <EditDialog title="Page with the player" action="Save page" needs={STREAM} success="Page saved" refresh={refresh} onClose={onClose} save={saveTo(path, v)} problem={() => shareProblem(d)} body={() => shareBody(d, v.publicDetails) as Record<string, unknown> | null}>
      <p className="muted small">The player shows this to viewers.</p>
      <Field label="Title (optional)"><input value={d.title} onChange={set('title')} /></Field>
      <Field label="Page that is shared (optional)" hint="Where people get to when they share the video."><input inputMode="url" value={d.share_link} placeholder="https://example.com/videos/welcome" onChange={set('share_link')} /></Field>
      <Field label="Your channel (optional)" hint="Where a click on the logo leads."><input inputMode="url" value={d.channel_link} placeholder="https://example.com" onChange={set('channel_link')} /></Field>
      <Field label="Logo (optional)" hint="The address of a picture."><input inputMode="url" value={d.logo} placeholder="https://example.com/logo.png" onChange={set('logo')} /></Field>
    </EditDialog>
  );
}

function DeletionDialog({ video, path, refresh, onClose }: Edit) {
  const v = useOpened(video), old = dayOf(v.scheduledDeletion), [day, setDay] = useState(old), uploaded = v.uploaded ?? v.created;
  return (
    <EditDialog
      title="Delete on a day" action="Save day" needs={STREAM} success="Day saved" refresh={refresh} onClose={onClose} save={saveTo(path, v)} problem={() => deletionProblem(day, uploaded)} body={() => (day === old ? null : { scheduledDeletion: deletionTime(day) })}
      sure={() => ask({ title: `Delete ${nameOf(v)} on ${new Date(deletionTime(day)).toLocaleDateString(undefined, { dateStyle: 'long' })}?`, body: 'Cloudflare deletes the video on its own, without asking again. Until then, you can take this back here.', action: 'Set this day' })}
    >
      <Field label="Day" hint="The video is there until the end of this day."><DateInput type="date" min={firstDeletion(uploaded)} value={day} onChange={(e) => setDay(e.target.value)} /></Field>
      <p className="muted small row"><CalendarClock size={14} /> <span>The earliest day is 30 days after the upload.</span></p>
    </EditDialog>
  );
}

function ClipDialog({ video: v, path, refresh, onClose }: Edit) {
  const [start, setStart] = useState('0:00'), [end, setEnd] = useState(length(Math.min(v.duration && v.duration > 0 ? v.duration : 30, 30))), [name, setName] = useState(`${nameOf(v)}, part`);
  const from = secondsOf(start), to = secondsOf(end), long = from !== null && to !== null && to > from ? to - from : null;
  return (
    <EditDialog
      title="Cut out a part" action="Make new video" needs={STREAM} success="Cloudflare is cutting the new video" refresh={refresh} onClose={onClose} problem={() => clipProblem(start, end, v.duration)}
      body={() => ({ clippedFromVideoUID: v.uid, startTimeSeconds: from, endTimeSeconds: to, meta: { name: name.trim() } })}
      save={async (body) => {
        // A video that was made private meanwhile must not get a public part.
        const now = await get<Video>(path), access = { ...(now.requireSignedURLs && { requireSignedURLs: true }), ...(now.allowedOrigins?.length && { allowedOrigins: now.allowedOrigins }), ...(now.creator && { creator: now.creator }) };
        const { result } = await call<Video>({ method: 'POST', path: path.replace(/[^/]+$/, 'clip'), body: { ...body, ...access } });
        if (result?.uid) openVideo(result.uid);
      }}
    >
      <div className="cols">
        <Field label="Starts at" hint="Minutes and seconds"><input inputMode="numeric" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
        <Field label="Ends at" hint={v.duration && v.duration > 0 ? `The video ends at ${length(v.duration)}` : undefined}><input inputMode="numeric" value={end} onChange={(e) => setEnd(e.target.value)} /></Field>
      </div>
      <Field label="Name of the new video"><input value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <p className="muted small">{long ? `The new video is ${length(long)} long and counts as stored video of its own. ` : ''}It has the same access as this one, but no captions and no day on which it is deleted.</p>
    </EditDialog>
  );
}
