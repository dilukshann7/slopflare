import { Download, ExternalLink, Image as ImageIcon, KeyRound, Link2, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import { useAccount } from '../lib/account';
import { bridge, call, enc, get, saveAs, useAction, useApi } from '../lib/api';
import { fresh, useOpened } from '../lib/careful';
import { ago, bytes, dash, dateTime } from '../lib/format';
import { baseOf, LINK_TIMES, metaBody, META_LIMIT, metaProblem, metaRows, pictureName, signed, variantOf, variantSize, type MetaRow, type Picture } from '../lib/images';
import { leave } from '../lib/leave';
import { go, useRoute } from '../lib/route';
import { RangePicker, useRange } from '../ui/figures';
import { ask, Async, Badge, Button, Card, CopyButton, Empty, Field, FormError, IconButton, Page, Tabs } from '../ui/kit';
import { IMAGES, keyValue, LIST, openPicture, PAGE, picturesKey, useDeletePicture, useImagesConfig, usePictureKeys, useVariants } from './images';
import { PictureFigures } from './images-analytics';
import { apiPicture, EditDialog, Line, Setting, Still, Toggle } from './media-parts';
import type { ItemProps } from './registry';

type Tab = 'overview' | 'metrics' | 'settings';
const TABS: [Tab, string][] = [['overview', 'Overview'], ['metrics', 'Metrics'], ['settings', 'Settings']];
interface Props { picture: Picture; path: string }

export function PicturePage({ id, tab: at }: ItemProps) {
  const account = useAccount(), path = `/accounts/${account.id}/images/v1/${enc(id)}`, query = useApi(['image', account.id, id], () => get<Picture>(path));
  const picture = query.data, tab = TABS.find(([t]) => t === at)?.[0] ?? 'overview', [range, setRange] = useRange('images', '7d');
  const save = useAction(() => saveAs({ path: `${path}/blob` }, picture?.filename || id.split('/').at(-1)!, IMAGES));
  return (
    <Page
      title={picture ? pictureName(picture) : '\u00a0'} back={{ label: 'Images', onClick: () => go(PAGE, LIST) }} part={TABS.find(([t]) => t === at)?.[1]}
      sub={picture && <span className="row"><Badge status={picture.requireSignedURLs ? 'paused' : 'active'} label={picture.requireSignedURLs ? 'Private' : 'Public'} /><span className="row" style={{ gap: 2, minWidth: 0 }}><span className="mono truncate">{id}</span> <CopyButton text={id} label="Copy ID" /></span></span>}
      actions={tab === 'metrics' ? <RangePicker value={range} onChange={setRange} /> : picture && <Button kind="primary" busy={save.isPending} onClick={() => save.mutate()}>{!save.isPending && <Download size={14} />} Save original</Button>}
    >
      <Tabs value={tab} onChange={(t) => openPicture(id, t)} tabs={TABS} />
      {tab === 'metrics' ? <PictureFigures range={range} id={id} /> : (
        <Async query={query} bare needs={IMAGES} rows={8}>{(p) => (tab === 'settings' ? <Settings picture={p} path={path} /> : <Overview picture={p} path={path} />)}</Async>
      )}
    </Page>
  );
}

/* ---------- Overview ---------- */

function Overview({ picture: p, path }: Props) {
  const [size, setSize] = useState<[number, number] | null>(null), blob = useApi<{ bytes?: number } | null>(['picture', 'original', p.id], () => apiPicture(`${path}/blob`), { enabled: false }), meta = metaRows(p.meta);
  return (
    <div className="stack">
      <div className="md-lead">
        <section className="card md-poster"><Still id={['original', p.id]} load={() => apiPicture(`${path}/blob`)} icon={ImageIcon} alt={pictureName(p)} className="md-wide md-whole" onSize={(w, h) => setSize([w, h])} /></section>
        <Card title="About this picture" actions={<Button onClick={() => openPicture(p.id, 'settings')}><Pencil size={14} /> Change</Button>}>
          <dl className="kv-list md-facts">
            <dt>Picture</dt><dd>{size ? `${size[0]} \u00d7 ${size[1]}` : dash}</dd>
            <dt>Size of the file</dt><dd>{blob.data?.bytes ? bytes(blob.data.bytes) : dash}</dd>
            <dt>Uploaded</dt><dd title={dateTime(p.uploaded)}>{ago(p.uploaded)}</dd>
            <dt>Who can see it</dt><dd>{p.requireSignedURLs ? 'Only people with a signed link' : 'Everybody with the address'}</dd>
            {p.creator && <><dt>Creator</dt><dd>{p.creator}</dd></>}
            {meta.map(([key, value]) => <div key={key} className="md-pair"><dt>{key}</dt><dd>{value}</dd></div>)}
          </dl>
        </Card>
      </div>
      {p.requireSignedURLs && <PrivateLink picture={p} />}
      <Sizes picture={p} />
    </div>
  );
}

/** An address for each variant, and one for any size if that is allowed. */
function Sizes({ picture: p }: { picture: Picture }) {
  const { data: variants = [] } = useVariants(), { query: config } = useImagesConfig(), [width, setWidth] = useState('800'), urls = p.variants ?? [];
  const free = urls[0] && !p.requireSignedURLs && config.data?.flexible_variants, w = Number(width), good = Number.isInteger(w) && w > 0 && w <= 12_000;
  return (
    <Card title="Addresses" actions={<Button onClick={() => go(PAGE, 'variants')}>Change variants</Button>}>
      {!urls.length ? <Empty title="No variants yet" action={<Button kind="primary" onClick={() => go(PAGE, 'variants')}>Open variants</Button>}>A variant is a named size. Make one to get an address for this picture.</Empty> : (
        <div className="md-lines">
          {urls.map((url) => {
            const name = variantOf(url), found = variants.find((v) => v.id === name), locked = p.requireSignedURLs && !found?.neverRequireSignedURLs;
            return <Line key={url} label={name} value={url} open={!locked} shown={<>{url}{locked && <span className="faint"> needs a signature</span>}</>}>{variantSize(found) && <span className="small faint md-size">{variantSize(found)}</span>}</Line>;
          })}
          {free && (
            <div className="md-line">
              <label className="muted row" htmlFor="md-width">Any width</label>
              <span className="row md-any"><input id="md-width" inputMode="numeric" value={width} onChange={(e) => setWidth(e.target.value)} /><span className="mono truncate">{good ? `${baseOf(urls[0])}/w=${w}` : 'Enter a width between 1 and 12,000 pixels.'}</span></span>
              <span className="row">{good && <><CopyButton text={`${baseOf(urls[0])}/w=${w}`} label="Copy address with this width" /><IconButton label="Open the picture in this width" onClick={() => bridge.openExternal(`${baseOf(urls[0])}/w=${w}`)}><ExternalLink size={14} /></IconButton></>}</span>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

function PrivateLink({ picture: p }: { picture: Picture }) {
  const urls = p.variants ?? [], { path, query: keys } = usePictureKeys(), [variant, setVariant] = useState(urls[0] ?? ''), [key, setKey] = useState(''), [hours, setHours] = useState('24'), [made, setMade] = useState<{ url: string; until: number } | null>(null);
  const names = keys.data ?? [], used = names.includes(key) ? key : names[0];
  // The link is signed on this computer. The key is read for it, used and forgotten.
  const make = useAction(async () => {
    const until = Math.floor(Date.now() / 1000) + Number(hours) * 3600;
    setMade({ url: await signed(variant, await keyValue(path, used), until), until: until * 1000 });
  }, { success: 'Link made', needs: IMAGES });
  if (!urls.length) return null;
  return (
    <Card title="Link for this private picture">
      <div className="md-embed">
        <p className="muted small">Everybody who has the link can see the picture until it ends. To end all links early, delete the key that signed them.</p>
        <div className="row wrap md-make">
          <Field label="Size"><select value={variant} onChange={(e) => setVariant(e.target.value)}>{urls.map((u) => <option key={u} value={u}>{variantOf(u)}</option>)}</select></Field>
          <Field label="Works for"><select value={hours} onChange={(e) => setHours(e.target.value)}>{LINK_TIMES.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></Field>
          {names.length > 1 && <Field label="Signed with"><select value={used} onChange={(e) => setKey(e.target.value)}>{names.map((n) => <option key={n}>{n}</option>)}</select></Field>}
          <Button kind="primary" busy={make.isPending} disabled={!used} onClick={() => make.mutate()}>{!make.isPending && <Link2 size={14} />} {made ? 'Make a new link' : 'Make link'}</Button>
        </div>
        <FormError error={keys.error} />
      </div>
      {made && <div className="md-lines"><Line label="Signed link" value={made.url} open secret /><p className="small muted md-text" role="status">Works until {dateTime(made.until)}. Slopflare forgets it when you leave this page.</p></div>}
    </Card>
  );
}

/* ---------- Settings ---------- */

interface Edit extends Props { refresh: unknown[][]; onClose: () => void }

function Settings({ picture: p, path }: Props) {
  const account = useAccount(), [open, setOpen] = useState<'details' | 'access' | null>(null), meta = metaRows(p.meta), remove = useDeletePicture(() => leave([PAGE, LIST, p.id], PAGE, LIST));
  const edit: Edit = { picture: p, path, refresh: [['image', account.id, p.id], picturesKey(account.id)], onClose: () => setOpen(null) };
  return (
    <div className="stack">
      <Card>
        <Setting title="Who can see it" action={<Button onClick={() => setOpen('access')}><Pencil size={14} /> Change access</Button>}>{p.requireSignedURLs ? 'Only people with a signed link.' : 'Everybody who knows the address.'}</Setting>
        <Setting title="Details" action={<Button onClick={() => setOpen('details')}><Pencil size={14} /> Change details</Button>}>{meta.length ? meta.map(([k, v]) => `${k}: ${v}`).join(', ') : 'No details yet. Only you and your programs see them.'}{p.creator && `${meta.length ? '.' : ''} Creator: ${p.creator}.`}</Setting>
      </Card>
      <Card><Setting title="Delete this picture" action={<Button kind="danger" busy={remove.busy} onClick={() => remove.start(p)}><Trash2 size={14} /> Delete picture</Button>}>The original and all sizes are gone for good. To keep a copy, save the original first.</Setting></Card>
      {open === 'access' && <AccessDialog {...edit} />}
      {open === 'details' && <DetailsDialog {...edit} />}
    </div>
  );
}

function AccessDialog({ picture, path, refresh, onClose }: Edit) {
  const p = useOpened(picture), [isPrivate, setPrivate] = useState(!!p.requireSignedURLs), route = useRoute();
  return (
    <EditDialog
      title="Who can see it" action="Save access" needs={IMAGES} success="Access saved" refresh={refresh} onClose={onClose} problem={() => null} body={() => (isPrivate === !!p.requireSignedURLs ? null : isPrivate)}
      sure={(on) => ask(on ? { title: 'Make this picture private?', body: 'It gets a new ID and new addresses. All websites that show it now get an error in its place, until you enter a signed link there.', action: 'Make private' } : { title: 'Let everybody see it?', body: 'Everybody who knows the address can see this picture. It gets a new ID and new addresses, and links that were signed stop working.', action: 'Make public' })}
      save={async (requireSignedURLs) => {
        const { result } = await call<Picture>({ method: 'PATCH', path, body: { requireSignedURLs } });
        // Cloudflare gives the picture a new ID with this change.
        if (result?.id && result.id !== p.id && route[2] === p.id) openPicture(result.id, 'settings');
      }}
    >
      <Toggle label="Private" text="Only signed links show the picture. Variants that are always public still work." checked={isPrivate} onChange={setPrivate} />
      <p className="muted small row"><KeyRound size={14} /><span>Cloudflare gives the picture a new ID when this changes, so its addresses change too.</span></p>
    </EditDialog>
  );
}

function DetailsDialog({ picture, path, refresh, onClose }: Edit) {
  const p = useOpened(picture), [rows, setRows] = useState<MetaRow[]>(() => [...metaRows(p.meta), ...(p.meta && Object.keys(p.meta).length ? [] : [['', ''] as MetaRow])]), [creator, setCreator] = useState(p.creator ?? '');
  const set = (at: number, part: 0 | 1, value: string) => setRows(rows.map((r, i) => (i === at ? (part ? [r[0], value] : [value, r[1]]) : r)));
  return (
    <EditDialog
      wide title="Details" action="Save details" needs={IMAGES} success="Details saved" refresh={refresh} onClose={onClose} problem={() => metaProblem(rows, p.meta)}
      body={() => { const metadata = metaBody(rows, p.meta), b = { ...(JSON.stringify(metadata) !== JSON.stringify(p.meta ?? {}) && { metadata }), ...(creator.trim() !== (p.creator ?? '') && { creator: creator.trim() }) }; return Object.keys(b).length ? b as Record<string, unknown> : null; }}
      save={async (body) => {
        // Cloudflare replaces all details, so a change from elsewhere must not get lost. It takes them under another name than it gives them.
        const { metadata, ...rest } = body;
        await fresh(path, p, { ...rest, ...(metadata ? { meta: metadata } : {}) }, 'picture');
        await call({ method: 'PATCH', path, body });
      }}
    >
      <p className="muted small">Notes for you and your programs, for example a title or the photographer. Visitors do not see them. All together may have {META_LIMIT} bytes.</p>
      <div className="md-rows">
        {rows.map(([key, value], i) => (
          <div className="row" key={i}>
            <input aria-label={`Name ${i + 1}`} placeholder="Name" value={key} spellCheck={false} onChange={(e) => set(i, 0, e.target.value)} />
            <input aria-label={`Value ${i + 1}`} placeholder="Value" value={value} onChange={(e) => set(i, 1, e.target.value)} />
            <IconButton label={`Remove ${key || `line ${i + 1}`}`} onClick={() => setRows(rows.filter((_, n) => n !== i))}><X size={15} /></IconButton>
          </div>
        ))}
        <Button onClick={() => setRows([...rows, ['', '']])}><Plus size={14} /> Add detail</Button>
      </div>
      <Field label="Creator (optional)" hint="An ID of your own, for example of the person who uploaded it."><input value={creator} spellCheck={false} onChange={(e) => setCreator(e.target.value)} /></Field>
    </EditDialog>
  );
}
