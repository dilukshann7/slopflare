import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { ExternalLink, Lock, Plus, Trash2, Video as VideoIcon } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { SECTIONS } from '../data/resources';
import { useAccount } from '../lib/account';
import { bridge, call, enc, useAction, type CfError } from '../lib/api';
import { ago, bytes, dateTime } from '../lib/format';
import { usePins } from '../lib/pins';
import { createBody } from '../lib/resource';
import { go } from '../lib/route';
import { length, listQuery, moves, nameOf, nextBefore, plays, progress, readVideos, stateName, STATES, stillOf, unique, type Video, type VideoFilter, type VideoState } from '../lib/stream';
import { ask, Async, Badge, Button, Card, Empty, IconButton, SearchBox } from '../ui/kit';
import { RowPin } from '../ui/pin';
import { FormDialog } from '../ui/resource';
import { confirmWord, exact, More, Still, webPicture } from './media-parts';
import { UploadVideo } from './uploads';

export const STREAM = 'Stream';
export const PAGE = 'stream', VIDEOS = 'videos', LIVE = 'live';
/** Everything that shows videos in a list. Uploads refresh it too. */
export const videosKey = (account: string) => ['resource', `/accounts/${account}/stream`];
export const openVideo = (id: string, tab?: string) => go(PAGE, VIDEOS, id, ...(tab ? [tab] : []));

interface Batch { videos: Video[]; total?: number; from?: string }
export function useVideos(filter: VideoFilter) {
  const account = useAccount(), path = `/accounts/${account.id}/stream`;
  return useInfiniteQuery<Batch, CfError, Batch[], unknown[], string | undefined>({
    queryKey: [...videosKey(account.id), 'pages', filter],
    initialPageParam: undefined,
    queryFn: async ({ pageParam }) => ({ ...readVideos((await call({ path, query: listQuery(filter, pageParam), raw: true })).text ?? '{}'), from: pageParam }),
    getNextPageParam: ({ videos, from }) => nextBefore(videos, from),
    select: ({ pages }) => pages,
    placeholderData: keepPreviousData,
    // Videos on their way change by themselves. A long list would ask for all of its pages each time.
    refetchInterval: ({ state: { data } }) => (data && data.pages.length < 3 && data.pages.some((p) => p.videos.some(moves)) ? 15_000 : false),
  });
}

/** A still, or a sign for a video that has none yet. A private one cannot be loaded without a link of its own. */
export const VideoStill = ({ video, height, className, children }: { video: Video; height: number; className?: string; children?: ReactNode }) => {
  const url = video.readyToStream !== false && !video.requireSignedURLs && video.thumbnail ? stillOf(video.thumbnail, height) : undefined;
  return <Still id={['video', video.uid, height, video.thumbnailTimestampPct ?? 0]} load={url ? () => webPicture(url) : undefined} icon={video.requireSignedURLs ? Lock : VideoIcon} alt="" className={className}>{children}</Still>;
};
export function VideoBadge({ video }: { video: Video }) {
  const state = video.status?.state, part = state === 'inprogress' ? progress(video) : null;
  return <Badge status={state ?? 'unknown'} label={`${stateName(state)}${part === null ? '' : ` ${Math.round(part)}%`}`} />;
}

export function useDeleteVideo(onDone?: () => void) {
  const account = useAccount();
  const remove = useAction((v: Video) => call({ method: 'DELETE', path: `/accounts/${account.id}/stream/${enc(v.uid)}` }), { success: 'Video deleted', refresh: [videosKey(account.id), ['stream-usage', account.id]], needs: STREAM, onDone });
  const start = async (v: Video) => {
    const name = nameOf(v);
    if (await ask({ title: `Delete ${name}?`, body: 'The video is gone for good, with its captions and downloads. Websites that show it get an error in its place.', action: 'Delete video', typeToConfirm: confirmWord(name) })) remove.mutate(v);
  };
  return { start, busy: remove.isPending };
}

export function VideoRows({ videos }: { videos: Video[] }) {
  const account = useAccount(), pins = usePins(account.id), remove = useDeleteVideo();
  return (
    <div className="table-wrap">
      <table className="md-table">
        <thead><tr><th>Video</th><th>State</th><th className="num">Length</th><th className="num">Size</th><th>Added</th><th><span className="sr">Actions</span></th></tr></thead>
        <tbody>
          {videos.map((v) => {
            const name = nameOf(v);
            return (
              <tr key={v.uid}>
                <td>
                  <div className="md-item">
                    <VideoStill video={v} height={108} />
                    <div><div className="cell"><button type="button" className="link" title={name} onClick={() => openVideo(v.uid)}>{name}</button></div><div className="small faint cell">{v.requireSignedURLs ? 'Private' : name === v.uid ? 'Without a name' : v.uid}</div></div>
                  </div>
                </td>
                <td title={v.status?.errorReasonText || undefined}><VideoBadge video={v} /></td>
                <td className="num">{length(v.duration)}</td>
                <td className="num">{v.size ? bytes(v.size) : '\u2013'}</td>
                <td title={dateTime(v.created)}>{ago(v.created)}</td>
                <td className="end">
                  <RowPin pin={{ name, to: [PAGE, VIDEOS, v.uid], note: 'Video' }} pins={pins} />
                  {plays(v) && !v.requireSignedURLs && <IconButton label={`Play ${name} in the browser`} title="Play in the browser" onClick={() => bridge.openExternal(v.preview!)}><ExternalLink size={15} /></IconButton>}
                  <IconButton label={`Delete ${name}`} danger disabled={remove.busy} onClick={() => remove.start(v)}><Trash2 size={15} /></IconButton>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const DEF = SECTIONS.stream.find((d) => d.id === VIDEOS)!;
/** Cloudflare downloads the file itself. */
function AddFromUrl({ onClose }: { onClose: () => void }) {
  const account = useAccount();
  const add = useAction((body: unknown) => call({ method: 'POST', path: `/accounts/${account.id}/${DEF.create!.path}`, body }), { success: 'Cloudflare is downloading the video', refresh: [videosKey(account.id)], needs: STREAM, inline: true, onDone: onClose });
  return <FormDialog title="Add from URL" action="Add" mode="create" fields={DEF.fields!} body={(form) => createBody(DEF.fields!, form)} send={add.mutateAsync} onClose={onClose} />;
}

/** All videos, newest first. Cloudflare searches and filters them, so nothing is missing in a large library. */
export function VideoList() {
  const [text, setText] = useState(''), [words, setWords] = useState(''), [state, setState] = useState<'' | VideoState>(''), [adding, setAdding] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setWords(text.trim()), 400);
    return () => clearTimeout(timer);
  }, [text]);
  const query = useVideos({ words, state }), filtered = !!words || !!state, videos = unique((query.data ?? []).map((p) => p.videos)), total = query.data?.[0]?.total;
  const add = <Button kind="primary" onClick={() => setAdding(true)}><Plus size={15} /> Add from URL</Button>, none = !videos.length && !filtered && !query.isPlaceholderData;
  const clear = () => { setText(''); setWords(''); setState(''); };
  return (
    <Card
      title={<><h2>Videos</h2>{total !== undefined && !query.isPlaceholderData && <span className="count">{exact(total)}</span>}</>}
      actions={query.data && !none && (
        <>
          <SearchBox value={text} onChange={setText} placeholder="Search by name" />
          <select aria-label="State" value={state} onChange={(e) => setState(e.target.value as VideoState)}><option value="">Every state</option>{Object.entries(STATES).map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>
          <UploadVideo />{add}
        </>
      )}
    >
      <Async query={query} needs={STREAM} rows={7}>
        {() => none ? <Empty title="No videos yet" action={<div className="row"><UploadVideo />{add}</div>}>{DEF.about}</Empty>
          : !videos.length ? <Empty title="No video fits" action={<Button onClick={clear}>Show all videos</Button>}>{words && `Cloudflare looked for “${words}” in the names${state ? ` of videos with the state “${STATES[state]}”` : ''}.`}</Empty>
          : <><VideoRows videos={videos} /><More query={query} shown={videos.length} total={total} what={filtered ? 'videos that fit' : 'videos'} /></>}
      </Async>
      {adding && <AddFromUrl onClose={() => setAdding(false)} />}
    </Card>
  );
}
