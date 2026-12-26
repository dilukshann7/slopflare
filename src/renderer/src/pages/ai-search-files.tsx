import { keepPreviousData, useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { CircleAlert, Download, RotateCw, Trash2, Upload } from 'lucide-react';
import { useEffect, useState } from 'react';
import { fileProblem, hasSource, isBuiltin, isPicture, itemStatus, plural, STATUS, UPLOADS, type Chunk, type Item } from '../lib/ai-search';
import { ownFields } from '../lib/ai-search-forms';
import { bridge, call, CfError, enc, get, saveAs, useAction } from '../lib/api';
import { SEARCH_WORDS } from '../lib/search-words';
import { ago, bytes, dash, dateTime, num, visible } from '../lib/format';
import { ask, Async, Badge, Button, Card, CopyButton, Dialog, Empty, ErrorBox, IconButton, SearchBox, Tabs } from '../ui/kit';
import { toast } from '../ui/toast';
import { NEEDS, open as openTab, useInstance, useTold, type SearchTabProps } from './ai-search-data';
import { usePolling } from './compute-parts';

const PAGE = 50;
interface Batch { items: Item[]; total: number; page: number }

export function SearchFiles({ instance: i, space, open }: SearchTabProps) {
  const { path, key } = useInstance(space, i.id), client = useQueryClient(), told = useTold();
  const status = open && open in STATUS ? open : '';
  const [text, setText] = useState(''), [words, setWords] = useState('');
  const [shown, setShown] = useState<Item | null>(null);
  const [problem, setProblem] = useState<Error | null>(null), [sending, setSending] = useState('');
  // Cloudflare searches through all files, so it is asked only after the typing stops.
  useEffect(() => {
    const timer = setTimeout(() => setWords(text.trim()), 400);
    return () => clearTimeout(timer);
  }, [text]);

  const list = useInfiniteQuery<Batch, CfError, Batch[], unknown[], number>({
    queryKey: [...key, 'items', status, words], initialPageParam: 1, placeholderData: keepPreviousData,
    queryFn: async ({ pageParam }) => {
      const res = await call<Item[]>({ path: `${path}/items`, query: { page: pageParam, per_page: PAGE, ...(status && { status }), ...(words && { search: words }) } });
      return { items: res.result ?? [], total: Number((res.resultInfo as { total_count?: number } | undefined)?.total_count ?? 0), page: pageParam };
    },
    getNextPageParam: ({ items, total, page }) => (items.length === PAGE && page * PAGE < total ? page + 1 : undefined),
    select: (data) => data.pages,
  });
  const items = list.data?.flatMap((b) => b.items) ?? [], total = list.data?.[0].total ?? 0;
  usePolling(`ai-search-items-${space}-${i.id}`, items.some((f) => f.status === 'queued' || f.status === 'running'), 6000, list.refetch);
  const refresh = () => client.invalidateQueries({ queryKey: key });

  const act = useAction(({ item, kind }: { item: Item; kind: 'again' | 'delete' }) => call({ method: kind === 'again' ? 'PATCH' : 'DELETE', path: `${path}/items/${enc(item.id)}`, ...(kind === 'again' && { body: { next_action: 'INDEX' } }) }), {
    success: ({ kind }) => (kind === 'again' ? 'Cloudflare reads this file again' : 'File deleted'), refresh: [key], needs: NEEDS,
  });
  const again = async (item: Item) => { if (await told('Index this file again?', `Cloudflare reads ${visible(item.key)} again.`, 'Index again')) act.mutate({ item, kind: 'again' }); };
  const remove = async (item: Item) => {
    if (await ask({ title: 'Delete this file?', body: <><b>{visible(item.key)}</b> is deleted from the storage of this instance, and searches do not find it any more. This cannot be undone.</>, action: 'Delete file' })) { setShown(null); act.mutate({ item, kind: 'delete' }); }
  };
  const save = (item: Item) => void saveAs({ path: `${path}/items/${enc(item.id)}/download` }, item.key.split('/').pop()!, NEEDS);

  const upload = async () => {
    setProblem(null);
    try {
      if (i.paused) throw new Error(SEARCH_WORDS.ai_search_is_paused);
      const file = await bridge.chooseFile(UPLOADS);
      if (!file) return;
      const wrong = fileProblem(file, !!i.indexing_options?.use_ocr);
      if (wrong) throw new Error(wrong);
      const [old] = await get<Item[]>(`${path}/items`, { key: file.name, source: 'builtin' }) ?? [];
      if (old && !(await ask({ title: 'Replace the file?', body: <>There is already an uploaded file with the name <b>{visible(file.name)}</b>. It is deleted, and the new one takes its place.{ownFields(old.metadata).length > 0 && ` What an app stored with it is lost (${ownFields(old.metadata).join(', ')}), so searches that filter by that do not find the new file.`}</>, action: 'Replace file' }))) return;
      if (!(await told('Upload this file?', `Cloudflare stores ${visible(file.name)} and reads it at once.${isPicture(file.name) ? ' A model describes what is in the picture, which costs a little more.' : ''}`, 'Upload'))) return;
      setSending(file.name);
      const send = async () => { const res = await bridge.uploadFile(file.id, `${path}/items`); if (!res.ok) throw new CfError(res.errors, res.status); };
      await send().catch(async (e: Error) => {
        // Cloudflare does not replace a file. The old one goes only when nothing else speaks against the new one.
        if (!old || !(e instanceof CfError) || !e.errors.some((x) => x.message === 'item_key_already_exist')) throw e;
        await call({ method: 'DELETE', path: `${path}/items/${enc(old.id)}` });
        await send().catch((again: Error) => { throw new Error(`The old file is deleted, but the new one was not uploaded. Upload it again. ${again.message}`); });
      });
      toast.ok(`${visible(file.name)} is uploaded. It can be found in a moment`);
      await refresh();
    } catch (e) {
      setProblem(e as Error);
    } finally {
      setSending('');
    }
  };
  const button = <Button kind="primary" busy={!!sending} onClick={upload}>{!sending && <Upload size={14} />} Upload file</Button>;
  const filtering = !!(status || words);

  return (
    <div className="stack">
      {problem && (problem instanceof CfError ? <ErrorBox error={problem} bare needs={NEEDS} /> : <Note>{problem.message}</Note>)}
      <Card
        title={<><h2>Files</h2>{!!list.data && <span className="count">{num(total)}</span>}</>}
        actions={<>
          <SearchBox value={text} onChange={setText} placeholder="Find a file" />
          <select aria-label="State" value={status} onChange={(e) => openTab(space, i.id, 'files', ...(e.target.value ? [e.target.value] : []))}>
            <option value="">All states</option>
            {Object.entries(STATUS).map(([id, { label }]) => <option key={id} value={id}>{label}</option>)}
          </select>
          {button}
        </>}
      >
        <Async query={{ data: list.data, error: list.error, isRefetchError: list.isRefetchError, dataUpdatedAt: list.dataUpdatedAt, refetch: list.refetch }} needs={NEEDS} rows={8}>
          {() => !items.length ? (filtering
            ? <Empty title="No file matches" action={<Button onClick={() => { setText(''); setWords(''); openTab(space, i.id, 'files'); }}>Show all files</Button>} />
            : <Empty title="No files yet" action={button}>{hasSource(i) ? 'The first run may still be on its way. You can also upload files here.' : 'PDF, Word, Excel, pictures, web pages, Markdown and code can be read. Most files can have 4 MiB, and plain text 10 MiB.'}</Empty>) : (
            <>
              <div className={`table-wrap ${list.isPlaceholderData ? 'am-old' : ''}`}>
                <table>
                  <thead><tr><th>File</th><th>State</th><th className="num">Pieces</th><th className="num">Size</th><th>Seen</th><th><span className="sr">Actions</span></th></tr></thead>
                  <tbody>
                    {items.map((f) => {
                      const { label, badge } = itemStatus(f.status), name = visible(f.key);
                      return (
                        <tr key={f.id}>
                          <td>
                            <div className="cell am-file" title={name}><button className="link" onClick={() => setShown(f)}>{name}</button></div>
                            {f.error && f.status !== 'completed' && <div className="small am-bad cell am-file" title={f.error}>{f.error}</div>}
                          </td>
                          <td><Badge status={badge} label={label} /></td>
                          <td className="num">{num(f.chunks_count)}</td>
                          <td className="num">{f.file_size === null ? dash : bytes(f.file_size)}</td>
                          <td title={dateTime(f.last_seen_at)}>{ago(f.last_seen_at)}</td>
                          <td className="end">
                            <IconButton label={`Index ${name} again`} disabled={act.isPending} onClick={() => again(f)}><RotateCw size={15} /></IconButton>
                            {isBuiltin(f) && <IconButton label={`Save ${name}`} onClick={() => save(f)}><Download size={15} /></IconButton>}
                            {isBuiltin(f) && <IconButton label={`Delete ${name}`} danger disabled={act.isPending} onClick={() => remove(f)}><Trash2 size={15} /></IconButton>}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {list.hasNextPage && <div className="table-foot"><span>Showing {num(items.length)} of {num(total)}.</span><Button busy={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>Show more</Button></div>}
            </>
          )}
        </Async>
      </Card>
      {hasSource(i) && <p className="small muted">Uploaded files stand beside those of the source. Files of the source are deleted there, and the next run takes them out here.</p>}
      {shown && <FileDialog item={shown} path={path} keyOf={key} onClose={() => setShown(null)} onAgain={() => { setShown(null); void again(shown); }} />}
    </div>
  );
}

/** For what Cloudflare was not asked, or did not refuse. */
const Note = ({ children }: { children: string }) => <div className="note-box gw-alert" role="alert"><CircleAlert size={16} /><span>{children}</span></div>;

type Look = 'about' | 'text' | 'log';
function FileDialog({ item: f, path, keyOf, onClose, onAgain }: { item: Item; path: string; keyOf: unknown[]; onClose: () => void; onAgain: () => void }) {
  const [look, setLook] = useState<Look>('about'), { label, badge } = itemStatus(f.status), base = `${path}/items/${enc(f.id)}`;
  return (
    <Dialog wide title={visible(f.key)} onClose={onClose} footer={<><Button className="left" onClick={onAgain}><RotateCw size={14} /> Index again</Button><Button kind="primary" onClick={onClose}>Close</Button></>}>
      <Tabs tabs={[['about', 'About'], ['text', 'Text'], ['log', 'What happened']]} value={look} onChange={(next) => setLook(next as Look)} />
      {look === 'about' ? (
        <>
          {f.error && <Note>{f.error}</Note>}
          <dl className="gw-facts">
            <div><dt>State</dt><dd><Badge status={badge} label={label} /></dd></div>
            <div><dt>Comes from</dt><dd>{isBuiltin(f) ? 'Uploaded' : f.source_id ? visible(f.source_id.replace(/^[\w-]+:/, '')) : dash}</dd></div>
            <div><dt>Pieces</dt><dd>{num(f.chunks_count)}</dd></div>
            <div><dt>Size</dt><dd>{f.file_size === null ? dash : bytes(f.file_size)}</dd></div>
            <div><dt>First seen</dt><dd>{dateTime(f.created_at)}</dd></div>
            <div><dt>Last seen</dt><dd>{dateTime(f.last_seen_at)}</dd></div>
          </dl>
          {f.metadata && Object.keys(f.metadata).length > 0 && (
            <div className="table-wrap"><table><thead><tr><th>Field</th><th>Value</th></tr></thead><tbody>{Object.entries(f.metadata).map(([k, v]) => <tr key={k}><td>{k}</td><td><div className="cell am-file" title={String(v)}>{String(v)}</div></td></tr>)}</tbody></table></div>
          )}
        </>
      ) : look === 'text' ? <Pieces base={base} keyOf={[...keyOf, 'item', f.id]} /> : <FileLog base={base} keyOf={[...keyOf, 'item', f.id]} />}
    </Dialog>
  );
}

/** Texts of files are private: they are loaded when somebody looks, and forgotten when the window closes. */
function Pieces({ base, keyOf }: { base: string; keyOf: unknown[] }) {
  const STEP = 20;
  const list = useInfiniteQuery<{ chunks: Chunk[]; total: number; at: number }, CfError, { chunks: Chunk[]; total: number; at: number }[], unknown[], number>({
    queryKey: [...keyOf, 'chunks'], initialPageParam: 0, gcTime: 0,
    queryFn: async ({ pageParam }) => {
      const res = await call<Chunk[]>({ path: `${base}/chunks`, query: { limit: STEP, offset: pageParam } });
      return { chunks: res.result ?? [], total: Number((res.resultInfo as { total?: number } | undefined)?.total ?? 0), at: pageParam };
    },
    getNextPageParam: ({ chunks, total, at }) => (chunks.length === STEP && at + STEP < total ? at + STEP : undefined),
    select: (data) => data.pages,
  });
  return (
    <Async query={{ data: list.data, error: list.error, refetch: list.refetch }} needs={NEEDS} bare>
      {(pages) => {
        const chunks = pages.flatMap((p) => p.chunks);
        if (!chunks.length) return <Empty title="No text">This file has no pieces that searches could find.</Empty>;
        return (
          <div className="stack tight">
            <p className="small muted">{plural(pages[0].total, 'piece')}. Neighbours share some text, so that no thought is cut in two.</p>
            {chunks.map((c, n) => <div key={c.id} className="am-piece"><header><span>Piece {n + 1}</span><CopyButton text={c.text} label={`Copy piece ${n + 1}`} /></header><p>{c.text}</p></div>)}
            {list.hasNextPage && <div><Button busy={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>Show more</Button></div>}
          </div>
        );
      }}
    </Async>
  );
}

interface FileStep { action: string; message: string | null; errorType: string | null; chunkCount: number | null; processingTimeMs: number | null; timestamp: string }
function FileLog({ base, keyOf }: { base: string; keyOf: unknown[] }) {
  const list = useInfiniteQuery<{ steps: FileStep[]; cursor?: string }, CfError, FileStep[], unknown[], string | undefined>({
    queryKey: [...keyOf, 'log'], initialPageParam: undefined, gcTime: 0,
    queryFn: async ({ pageParam }) => {
      const res = await call<FileStep[]>({ path: `${base}/logs`, query: { limit: 100, ...(pageParam && { cursor: pageParam }) } });
      const { cursor, truncated } = (res.resultInfo ?? {}) as { cursor?: string | null; truncated?: boolean };
      return { steps: res.result ?? [], cursor: (truncated && cursor) || undefined };
    },
    getNextPageParam: ({ cursor }) => cursor,
    select: (data) => data.pages.flatMap((p) => p.steps),
  });
  return (
    <Async query={{ data: list.data, error: list.error, refetch: list.refetch }} needs={NEEDS} bare>
      {(steps) => !steps.length ? <Empty title="Nothing is recorded">Cloudflare has no record of what it did with this file.</Empty> : (
        <>
          <ul className="am-log">
            {steps.map((s, n) => (
              <li key={n} className={s.errorType ? 'bad' : undefined}>
                <time>{dateTime(s.timestamp)}</time>
                <span><b>{s.action.replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase())}</b>{s.message && `: ${s.message}`}<span className="faint">{[s.chunkCount !== null && plural(s.chunkCount, 'piece'), s.processingTimeMs !== null && `${num(s.processingTimeMs)} ms`].filter(Boolean).map((t) => `, ${t}`)}</span></span>
              </li>
            ))}
          </ul>
          {list.hasNextPage && <div><Button busy={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>Show more</Button></div>}
        </>
      )}
    </Async>
  );
}
