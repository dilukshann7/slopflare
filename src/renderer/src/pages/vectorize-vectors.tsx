import { keepPreviousData, useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, ScanSearch, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { bridge, call, useAction, type CfError } from '../lib/api';
import { num } from '../lib/format';
import { inParts, type Vector } from '../lib/vectorize';
import { ask, Async, Button, Card, CopyButton, Dialog, Empty, IconButton } from '../ui/kit';
import { NEEDS, open, useIndex, type VectorTabProps } from './vectorize-data';

const PAGE = 100;
interface Batch { vectors: { id: string }[]; totalCount?: number; isTruncated?: boolean; nextCursor?: string | null }

/** Deleting takes Vectorize a moment, so the list and the count are asked again a little later. */
export function useDeleteVectors(name: string) {
  const { path, key } = useIndex(name), client = useQueryClient();
  const again = () => { setTimeout(() => void client.invalidateQueries({ queryKey: key }), 4000); };
  const remove = useAction((all: string[]) => inParts(all, (ids) => call({ method: 'POST', path: `${path}/delete_by_ids`, body: { ids } })).finally(again), {
    success: (ids) => (ids.length === 1 ? 'The vector is being deleted. This can take a few seconds' : `${num(ids.length)} vectors are being deleted. This can take a few seconds`), needs: NEEDS,
  });
  return { busy: remove.isPending, start: async (ids: string[]) => {
    const one = ids.length === 1;
    if (!(await ask({ title: one ? 'Delete this vector?' : `Delete ${num(ids.length)} vectors?`, body: `Searches do not find ${one ? 'it' : 'them'} any more. An app would have to put ${one ? 'it' : 'them'} in again. This cannot be undone.`, action: one ? 'Delete vector' : 'Delete vectors' }))) return false;
    remove.mutate(ids);
    return true;
  } };
}

export function Vectors({ index: i }: VectorTabProps) {
  const { path, key } = useIndex(i.name), remove = useDeleteVectors(i.name);
  const [id, setId] = useState(''), [shown, setShown] = useState<string | null>(null), [picked, setPicked] = useState<string[]>([]);
  const list = useInfiniteQuery<Batch, CfError, Batch[], unknown[], string | undefined>({
    queryKey: [...key, 'vectors'], initialPageParam: undefined, placeholderData: keepPreviousData,
    queryFn: async ({ pageParam }) => (await call<Batch>({ path: `${path}/list`, query: { count: PAGE, ...(pageParam && { cursor: pageParam }) } })).result ?? { vectors: [] },
    getNextPageParam: (last) => (last.isTruncated && last.nextCursor) || undefined,
    select: (data) => data.pages,
  });
  const vectors = list.data?.flatMap((b) => b.vectors) ?? [], all = list.data?.[0].totalCount, marked = picked.filter((p) => vectors.some((v) => v.id === p));
  const toggle = (one: string, on: boolean) => setPicked(on ? [...marked, one] : marked.filter((p) => p !== one));
  return (
    <div className="stack">
      <Card
        title={<><h2>Vectors</h2>{all !== undefined && <span className="count">{num(all)}</span>}</>}
        actions={marked.length ? <Button kind="danger" busy={remove.busy} onClick={async () => { if (await remove.start(marked)) setPicked([]); }}><Trash2 size={14} /> Delete {num(marked.length)}</Button> : (
          <form className="row am-find" onSubmit={(e) => { e.preventDefault(); if (id.trim()) setShown(id.trim()); }}>
            <input aria-label="ID of a vector" placeholder="ID of a vector" spellCheck={false} value={id} onChange={(e) => setId(e.target.value)} />
            <Button type="submit" disabled={!id.trim()}>Open</Button>
          </form>
        )}
      >
        <Async query={{ data: list.data, error: list.error, isRefetchError: list.isRefetchError, dataUpdatedAt: list.dataUpdatedAt, refetch: list.refetch }} needs={NEEDS} rows={8}>
          {() => !vectors.length ? <Empty title="No vectors yet" action={<Button onClick={() => bridge.openExternal('https://developers.cloudflare.com/vectorize/best-practices/insert-vectors/')}>How to add vectors</Button>}>A Worker or Wrangler puts them in. New ones appear after a few seconds.</Empty> : (
            <>
              <div className="table-wrap">
                <table>
                  <thead><tr><th className="am-tick"><input type="checkbox" aria-label="Select all shown" checked={marked.length === vectors.length} onChange={(e) => setPicked(e.target.checked ? vectors.map((v) => v.id) : [])} /></th><th>ID</th><th><span className="sr">Actions</span></th></tr></thead>
                  <tbody>
                    {vectors.map((v) => (
                      <tr key={v.id}>
                        <td className="am-tick"><input type="checkbox" aria-label={`Select ${v.id}`} checked={marked.includes(v.id)} onChange={(e) => toggle(v.id, e.target.checked)} /></td>
                        <td><button className="link mono" onClick={() => setShown(v.id)}>{v.id}</button></td>
                        <td className="end">
                          <IconButton label={`Find vectors like ${v.id}`} onClick={() => open(i.name, 'try', v.id)}><ScanSearch size={15} /></IconButton>
                          <IconButton label={`Delete ${v.id}`} danger disabled={remove.busy} onClick={() => remove.start([v.id])}><Trash2 size={15} /></IconButton>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {list.hasNextPage && <div className="table-foot"><span>Showing {num(vectors.length)}{all !== undefined && ` of ${num(all)}`}.</span><Button busy={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>Show more</Button></div>}
            </>
          )}
        </Async>
      </Card>
      {shown !== null && <VectorDialog name={i.name} id={shown} onClose={() => setShown(null)} onDelete={async () => { if (await remove.start([shown])) setShown(null); }} />}
    </div>
  );
}

/** Loaded when somebody opens it, and forgotten afterwards: what stands beside a vector can be private. */
export function VectorDialog({ name, id, onClose, onDelete }: { name: string; id: string; onClose: () => void; onDelete?: () => void }) {
  const { path, key } = useIndex(name);
  const query = useQuery<{ vector: Vector | null }, CfError>({ queryKey: [...key, 'vector', id], gcTime: 0, queryFn: async () => ({ vector: (await call<Vector[]>({ method: 'POST', path: `${path}/get_by_ids`, body: { ids: [id] } })).result?.[0] ?? null }) });
  const vector = query.data?.vector, fields = Object.entries(vector?.metadata ?? {});
  return (
    <Dialog wide title={id} onClose={onClose} footer={<>{vector && onDelete && <Button className="left" kind="danger" onClick={onDelete}>Delete vector</Button>}{vector && <Button onClick={() => { onClose(); open(name, 'try', id); }}>Find similar ones <ArrowRight size={14} /></Button>}<Button kind="primary" onClick={onClose}>Close</Button></>}>
      <Async query={query} needs={NEEDS} bare>
        {() => !vector ? <Empty title="No vector has this ID">Capital letters count. A new vector can take a few seconds to appear.</Empty> : (
          <>
            {vector.namespace && <p>In the namespace <b>{vector.namespace}</b>.</p>}
            {fields.length ? (
              <div className="table-wrap"><table><thead><tr><th>Field</th><th>Value</th></tr></thead><tbody>{fields.map(([k, v]) => <tr key={k}><td>{k}</td><td className="am-value">{typeof v === 'object' ? <span className="mono">{JSON.stringify(v)}</span> : String(v)}</td></tr>)}</tbody></table></div>
            ) : <p className="muted">It has no fields.</p>}
            <div className="am-piece"><header><span>{num(vector.values?.length ?? 0)} numbers</span><CopyButton text={JSON.stringify(vector.values ?? [])} label="Copy all numbers" /></header><p className="mono">{(vector.values ?? []).slice(0, 24).map((n) => n.toFixed(4)).join(', ')}{(vector.values?.length ?? 0) > 24 && ' …'}</p></div>
          </>
        )}
      </Async>
    </Dialog>
  );
}
