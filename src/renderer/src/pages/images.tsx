import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink, Image as ImageIcon, Plus, Trash2, Upload } from 'lucide-react';
import { useState } from 'react';
import { SECTIONS } from '../data/resources';
import { useAccount } from '../lib/account';
import { bridge, call, copy, enc, explainText, get, useAction, useApi, type CfError } from '../lib/api';
import { ago, dateTime } from '../lib/format';
import { keyNameProblem, PICTURE_PAGE, pictureName, smallest, type Picture, type Variant } from '../lib/images';
import { usePins } from '../lib/pins';
import { createBody } from '../lib/resource';
import { go } from '../lib/route';
import { ask, Async, Button, Card, Empty, Field, IconButton, SearchBox } from '../ui/kit';
import { RowPin } from '../ui/pin';
import { FormDialog } from '../ui/resource';
import { toast } from '../ui/toast';
import { apiPicture, confirmWord, EditDialog, exact, More, SecretButton, Setting, Still, Toggle, useSecret, webPicture, type Loaded } from './media-parts';
import { Web } from './moving-parts';

export const IMAGES = 'Images', PAGE = 'images', LIST = 'images';
export const picturesKey = (account: string) => ['resource', `/accounts/${account}/images/v2`];
export const openPicture = (id: string, tab?: string) => go(PAGE, LIST, id, ...(tab ? [tab] : []));

/** Cloudflare answers with an object that has the names of the variants as its keys. */
export function useVariants() {
  const account = useAccount(), path = `/accounts/${account.id}/images/v1/variants`;
  // The key begins like that of the list of variants, so that it is loaded again after every change there.
  return useApi(['resource', path, null, 'sizes'], async () => Object.values((await get<{ variants?: Record<string, Variant> }>(path)).variants ?? {}));
}
export interface ImagesConfig { flexible_variants?: boolean; preserve_content_credentials?: boolean }
export function useImagesConfig() {
  const account = useAccount(), path = `/accounts/${account.id}/images/v1/config`, key = ['images-config', account.id];
  return { path, key, query: useApi(key, async () => (await get<ImagesConfig>(path)) ?? {}) };
}

/** A small public variant if the app can load it, and otherwise the original, made small here. */
const small = (path: string, p: Picture, variants: Variant[]) => async (): Promise<Loaded | null> => {
  const url = !p.requireSignedURLs && smallest(p.variants ?? [], variants);
  return (url && (await webPicture(url).catch(() => null))) || apiPicture(`${path}/${enc(p.id)}/blob`, 108);
};

export function useDeletePicture(onDone?: () => void) {
  const account = useAccount();
  const remove = useAction((p: Picture) => call({ method: 'DELETE', path: `/accounts/${account.id}/images/v1/${enc(p.id)}` }), { success: 'Picture deleted', refresh: [picturesKey(account.id), ['images-stats', account.id]], needs: IMAGES, onDone });
  const start = async (p: Picture) => {
    const name = pictureName(p);
    if (await ask({ title: `Delete ${name}?`, body: 'The original and all of its sizes are gone for good. Websites that show the picture get an error in its place.', action: 'Delete picture', typeToConfirm: confirmWord(name) })) remove.mutate(p);
  };
  return { start, busy: remove.isPending };
}

export function UploadPictures() {
  const account = useAccount();
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const upload = async () => {
    setBusy(true);
    try {
      const res = await bridge.uploadImages(account.id);
      if (!res) return;
      if (res.uploaded) toast.ok(`${plural(res.uploaded)} uploaded`);
      if (res.errors.length) toast.error(`${plural(res.errors.length)} could not be uploaded\n${res.errors.every((e) => e.endsWith(': Authentication error')) ? explainText('Authentication error', IMAGES) : res.errors.join('\n')}`);
      await Promise.all([picturesKey(account.id), ['images-stats', account.id]].map((queryKey) => client.invalidateQueries({ queryKey })));
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return <Button busy={busy} onClick={upload}>{!busy && <Upload size={14} />} Upload pictures</Button>;
}

const DEF = SECTIONS.images.find((d) => d.id === LIST)!;
const plural = (n: number) => `${n} picture${n === 1 ? '' : 's'}`;
function AddFromUrl({ onClose }: { onClose: () => void }) {
  const account = useAccount();
  const add = useAction((body: unknown) => call({ method: 'POST', path: `/accounts/${account.id}/images/v1`, form: Object.fromEntries(Object.entries(body as Record<string, unknown>).map(([k, v]) => [k, String(v)])) }), { success: 'Picture added', refresh: [picturesKey(account.id), ['images-stats', account.id]], needs: IMAGES, inline: true, onDone: onClose });
  return <FormDialog title="Add from URL" action="Add" mode="create" fields={DEF.fields!} body={(form) => createBody(DEF.fields!, form)} send={add.mutateAsync} onClose={onClose} />;
}

interface Batch { images: Picture[]; continuation_token?: string | null }

/** All pictures, page by page. Cloudflare cannot search by name, so the field looks through what is loaded. */
export function PictureList() {
  const account = useAccount(), base = `/accounts/${account.id}/images`, pins = usePins(account.id), remove = useDeletePicture();
  const [text, setText] = useState(''), [order, setOrder] = useState<'desc' | 'asc'>('desc'), [adding, setAdding] = useState(false);
  const query = useInfiniteQuery<Batch, CfError, Picture[], unknown[], string | undefined>({
    queryKey: [...picturesKey(account.id), 'pages', order], initialPageParam: undefined,
    queryFn: ({ pageParam }) => get<Batch>(`${base}/v2`, { per_page: PICTURE_PAGE, sort_order: order, continuation_token: pageParam }),
    getNextPageParam: ({ continuation_token: next }) => next || undefined,
    select: ({ pages }) => [...new Map(pages.flatMap((p) => p.images ?? []).map((p) => [p.id, p])).values()],
  });
  const stats = useApi(['images-stats', account.id], () => get<{ count?: { current?: number; allowed?: number } }>(`${base}/v1/stats`)), { data: variants } = useVariants();
  const pictures = query.data ?? [], words = text.trim().toLowerCase(), shown = words ? pictures.filter((p) => `${p.filename ?? ''}\n${p.id}\n${p.creator ?? ''}`.toLowerCase().includes(words)) : pictures;
  const add = <Button kind="primary" onClick={() => setAdding(true)}><Plus size={15} /> Add from URL</Button>;
  return (
    <Card
      title={<><h2>Pictures</h2>{pictures.length > 0 && <span className="count">{exact(stats.data?.count?.current ?? pictures.length)}</span>}</>}
      actions={pictures.length > 0 && (
        <>
          <SearchBox value={text} onChange={setText} placeholder="Name, ID or creator" />
          <select aria-label="Order" value={order} onChange={(e) => setOrder(e.target.value as 'asc' | 'desc')}><option value="desc">Newest first</option><option value="asc">Oldest first</option></select>
          <UploadPictures />{add}
        </>
      )}
    >
      <Async query={query} needs={IMAGES} rows={7}>
        {() => !pictures.length ? <Empty title="No pictures yet" action={<div className="row"><UploadPictures />{add}</div>}>{DEF.about}</Empty> : (
          <>
            {!shown.length ? <Empty title={`No loaded picture fits “${text.trim()}”`} action={<div className="row">{query.hasNextPage && <Button busy={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>Load more</Button>}<Button onClick={() => openPicture(text.trim())}>Open as an ID</Button></div>}>{query.hasNextPage ? 'Cloudflare cannot search by name. Load more pictures to look further, or enter the whole ID.' : 'All pictures were looked through.'}</Empty> : (
              <div className="table-wrap">
                <table className="md-table">
                  <thead><tr><th>Picture</th><th className="num">Sizes</th><th>Who can see it</th><th>Uploaded</th><th><span className="sr">Actions</span></th></tr></thead>
                  <tbody>
                    {shown.map((p) => {
                      const name = pictureName(p), url = !p.requireSignedURLs && p.variants?.[0];
                      return (
                        <tr key={p.id}>
                          <td>
                            <div className="md-item">
                              <Still id={['image', p.id]} load={small(`${base}/v1`, p, variants ?? [])} icon={ImageIcon} alt="" />
                              <div><div className="cell"><button type="button" className="link" title={name} onClick={() => openPicture(p.id)}>{name}</button></div>{name !== p.id && <div className="small faint cell">{p.id}</div>}</div>
                            </div>
                          </td>
                          <td className="num">{p.variants?.length ?? 0}</td>
                          <td>{p.requireSignedURLs ? 'Private' : 'Everybody'}</td>
                          <td title={dateTime(p.uploaded)}>{ago(p.uploaded)}</td>
                          <td className="end">
                            <RowPin pin={{ name, to: [PAGE, LIST, p.id], note: 'Picture' }} pins={pins} />
                            {url && <IconButton label={`Open ${name} in the browser`} title="Open in the browser" onClick={() => bridge.openExternal(url)}><ExternalLink size={15} /></IconButton>}
                            <IconButton label={`Delete ${name}`} danger disabled={remove.busy} onClick={() => remove.start(p)}><Trash2 size={15} /></IconButton>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <More query={query} shown={pictures.length} total={stats.data?.count?.current} what="pictures">{words && shown.length > 0 && `${exact(shown.length)} of them fit.`}</More>
          </>
        )}
      </Async>
      {adding && <AddFromUrl onClose={() => setAdding(false)} />}
    </Card>
  );
}

/* ---------- Delivery ---------- */

export interface SigningKey { name: string; value?: string }

/** What counts for all pictures: any size in the address, and the keys for private ones. */
export function ImagesSettings() {
  const { path, key, query } = useImagesConfig(), save = useAction((body: ImagesConfig) => call({ method: 'PATCH', path, body }), { success: 'Setting saved', refresh: [key], needs: IMAGES });
  const flexible = async (on: boolean) => {
    if (await ask(on ? { title: 'Allow every size?', body: 'Everybody can then choose the size of a public picture in its address. Private pictures still only have the sizes that you made.', action: 'Allow every size', safe: true } : { title: 'Allow only your sizes?', body: 'Addresses with a free size, such as w=400, stop working on every website that uses them.', action: 'Allow only my sizes' })) save.mutate({ flexible_variants: on });
  };
  return (
    <div className="stack">
      <Card title="Delivery">
        <Async query={query} needs={IMAGES} rows={2}>
          {(c) => (
            <div className="md-toggles">
              <Toggle label="Any size in the address" text="With an address such as …/w=400, a picture comes in a size for which there is no variant. Cloudflare calls this flexible variants." checked={!!c.flexible_variants} disabled={save.isPending} onChange={flexible} />
              <Toggle label="Keep content credentials" text="Leaves the proof in the picture that says where it comes from and how it was edited, if the original has one." checked={!!c.preserve_content_credentials} disabled={save.isPending} onChange={(on) => save.mutate({ preserve_content_credentials: on })} />
            </div>
          )}
        </Async>
      </Card>
      <PictureKeys />
    </div>
  );
}

/** Only the names. The values are secret, and Cloudflare sends them along with every answer. */
export function usePictureKeys(enabled = true) {
  const account = useAccount(), path = `/accounts/${account.id}/images/v1/keys`, key = ['images-keys', account.id];
  return { path, key, query: useApi(key, async () => ((await get<{ keys?: SigningKey[] }>(path)).keys ?? []).map((k) => k.name), { enabled }) };
}
export const keyValue = async (path: string, name: string) => {
  const found = (await get<{ keys?: SigningKey[] }>(path)).keys?.find((k) => k.name === name)?.value;
  if (!found) throw new Error('This key does not exist any more.');
  return found;
};

function PictureKeys() {
  const { path, key, query } = usePictureKeys(), [adding, setAdding] = useState(false);
  const remove = useAction((name: string) => call({ method: 'DELETE', path: `${path}/${enc(name)}` }).then(() => {}), { success: 'Key deleted', refresh: [key], needs: IMAGES });
  const last = query.data?.length === 1;
  return (
    <Card title="Signing keys" actions={query.data && <Button kind="primary" onClick={() => setAdding(true)}><Plus size={15} /> Make key</Button>}>
      <p className="small muted md-text">Your server signs the addresses of private pictures with a key. For a single link, open the picture instead. <Web to="https://developers.cloudflare.com/images/optimization/hosted-images/serve-private-images/">How to do it</Web></p>
      <Async query={query} needs={IMAGES} rows={2}>
        {(names) => names.map((name) => <KeyRow key={name} path={path} name={name} busy={remove.isPending} onDelete={async () => { if (await ask({ title: `Delete the key ${name}?`, body: `All links that were signed with it stop working at once.${last ? ' It is the last one, so Cloudflare makes a new key in its place.' : ''}`, action: 'Delete key', typeToConfirm: confirmWord(name) })) remove.mutate(name); }} />)}
      </Async>
      {adding && <KeyDialog path={path} taken={query.data ?? []} refresh={[key]} onClose={() => setAdding(false)} />}
    </Card>
  );
}
function KeyRow({ path, name, busy, onDelete }: { path: string; name: string; busy: boolean; onDelete: () => void }) {
  const secret = useSecret(() => keyValue(path, name), IMAGES);
  return (
    <Setting title={name} action={<span className="row">{secret.value && <Button onClick={() => copy(secret.value!, 'Key copied', true)}>Copy</Button>}<SecretButton of={name} what="key" busy={secret.busy} shown={!!secret.value} onShow={secret.show} onHide={secret.hide} /><IconButton label={`Delete the key ${name}`} danger disabled={busy} onClick={onDelete}><Trash2 size={15} /></IconButton></span>}>
      {secret.value ? <span className="mono">{secret.value}</span> : 'Hidden'}
    </Setting>
  );
}
function KeyDialog({ path, taken, refresh, onClose }: { path: string; taken: string[]; refresh: unknown[][]; onClose: () => void }) {
  const [name, setName] = useState('');
  return (
    <EditDialog title="Make key" action="Make key" needs={IMAGES} success="Key made" refresh={refresh} onClose={onClose} problem={() => keyNameProblem(name.trim(), taken)} body={() => name.trim()} save={(n) => call({ method: 'PUT', path: `${path}/${enc(n)}` }).then(() => {})}>
      <Field label="Name" hint="Up to 20 letters, digits, hyphens or underscores, for example the name of the website."><input value={name} maxLength={20} spellCheck={false} onChange={(e) => setName(e.target.value)} /></Field>
    </EditDialog>
  );
}
