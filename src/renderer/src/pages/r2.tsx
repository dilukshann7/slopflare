import { useQueryClient } from '@tanstack/react-query';
import { Activity, Download, ExternalLink, File, Files, Folder, FolderPlus, FolderUp, Globe, HardDrive, Link2, Plus, Trash2, Upload, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useAccount, useZones } from '../lib/account';
import { bridge, call, CfError, copy, enc, get, graphql, saveAs, useAction, useApi } from '../lib/api';
import { ago, bytes, dash, dateTime, num, visible } from '../lib/format';
import { leave } from '../lib/leave';
import { usePins } from '../lib/pins';
import { go, useRoute } from '../lib/route';
import { CORS_STARTER, dailyStorage, isPacked, JURISDICTIONS, latestUsage, lifecycleEffects, lifecycleRule, locationName, LOCATIONS, lockText, nameInside, publicUrl, readCors, usageName, zoneOf, type CorsRule, type LifecycleEffect, type LifecycleRule, type LockRule, type StorageRow } from '../lib/storage';
import { same } from '../lib/tunnel';
import type { Bucket, R2Object } from '../lib/types';
import { useWanted } from '../lib/wanted';
import { BarList, LineChart } from '../ui/chart';
import { ask, Async, Badge, Button, Card, CopyButton, Dialog, Empty, Field, FormError, IconButton, Page, SearchBox, Segmented, StaleNote, Switch, Tabs } from '../ui/kit';
import { RowPin } from '../ui/pin';
import { toast } from '../ui/toast';
import { DataCatalog } from './r2-catalog';
import { DropZone, TransferCards, TransferQuestion, UnfinishedUploads, useTransfers, type Transfers } from './r2-transfers';
import './storage.css';

type Jurisdiction = 'default' | 'eu' | 'us' | 'fedramp' | 'fedramp-high';
type Tab = 'files' | 'usage' | 'settings';
const TABS: [Tab, string][] = [['files', 'Files'], ['usage', 'Usage'], ['settings', 'Settings']];
const NEEDS = 'Workers R2 Storage';
/** Lists that a pin can point into. */
const FOLDERS = 'r2-folders', OBJECTS = 'r2-files';
const classLabel = (id?: string) => (id === 'InfrequentAccess' ? 'Infrequent access' : (id ?? dash));

export function R2({ bucket, jurisdiction }: { bucket?: string; jurisdiction?: string }) {
  return bucket ? <BucketView name={bucket} jurisdiction={jurisdiction ?? 'default'} /> : <List />;
}

/* ---------- Usage ---------- */

const hoursAgo = (days: number) => new Date(Math.floor(Date.now() / 3_600_000 - days * 24) * 3_600_000).toISOString();

async function storageRows(account: string, days: number, bucket?: string): Promise<StorageRow[]> {
  const data = await graphql<{ viewer: { accounts: { rows: StorageRow[] }[] } }>(
    `query BucketStorage($account: string!, $since: Time!, $until: Time!${bucket ? ', $bucket: string!' : ''}) {
      viewer { accounts(filter: { accountTag: $account }) {
        rows: r2StorageAdaptiveGroups(limit: 10000, filter: { datetime_geq: $since, datetime_leq: $until${bucket ? ', bucketName: $bucket' : ''} }, orderBy: [datetime_DESC]) {
          max { objectCount uploadCount payloadSize metadataSize }
          dimensions { bucketName datetime }
        }
      } }
    }`,
    { account, since: hoursAgo(days), until: new Date().toISOString(), ...(bucket ? { bucket } : {}) },
  );
  return data.viewer.accounts[0]?.rows ?? [];
}

async function requestTypes(account: string, bucket?: string): Promise<{ label: string; value: number }[]> {
  const data = await graphql<{ viewer: { accounts: { rows: { sum: { requests: number }; dimensions: { actionType: string } }[] }[] } }>(
    `query BucketRequests($account: string!, $since: Time!, $until: Time!${bucket ? ', $bucket: string!' : ''}) {
      viewer { accounts(filter: { accountTag: $account }) {
        rows: r2OperationsAdaptiveGroups(limit: 10000, filter: { datetime_geq: $since, datetime_leq: $until${bucket ? ', bucketName: $bucket' : ''} }) {
          sum { requests }
          dimensions { actionType }
        }
      } }
    }`,
    { account, since: hoursAgo(30), until: new Date().toISOString(), ...(bucket ? { bucket } : {}) },
  );
  return (data.viewer.accounts[0]?.rows ?? []).map((r) => ({ label: r.dimensions.actionType, value: r.sum.requests })).sort((a, b) => b.value - a.value);
}

const total = (rows: { value: number }[]) => rows.reduce((sum, r) => sum + r.value, 0);

/** One large figure. Shows a dash and the reason when Cloudflare does not provide it. */
function Figure({ icon: Icon, label, value, note, error }: { icon: LucideIcon; label: string; value?: string; note?: ReactNode; error?: Error | null }) {
  return (
    <div className="card tile">
      <span className="label"><span className="chip-icon"><Icon size={14} /></span>{label}</span>
      <span className="value">{value ?? (error ? dash : '\u00a0')}</span>
      <span className="note break">{value === undefined && error ? error.message : (note ?? '\u00a0')}</span>
    </div>
  );
}

/* ---------- Buckets ---------- */

interface Metrics {
  standard?: { published?: { payloadSize?: number; metadataSize?: number; objects?: number } };
  infrequentAccess?: { published?: { payloadSize?: number; metadataSize?: number; objects?: number } };
}
const sizeOf = (m?: { published?: { payloadSize?: number; metadataSize?: number } }) => (m?.published?.payloadSize ?? 0) + (m?.published?.metadataSize ?? 0);

const MAX_BUCKETS = 5000;

function List() {
  const account = useAccount();
  const pins = usePins(account.id);
  const path = `/accounts/${account.id}/r2/buckets`;
  const [jurisdiction, setJurisdiction] = useState<Jurisdiction>('default');
  const [text, setText] = useState('');
  const [creating, setCreating] = useState(false);
  const query = useApi(['r2', account.id, jurisdiction], async () => {
    const list: Bucket[] = [];
    let cursor: string | undefined;
    do {
      const res = await call<{ buckets: Bucket[] }>({ path, query: { per_page: 1000, cursor }, jurisdiction });
      list.push(...(res.result?.buckets ?? []));
      cursor = res.resultInfo?.cursor || undefined;
    } while (cursor && list.length < MAX_BUCKETS);
    return list;
  });
  const metrics = useApi(['r2-metrics', account.id], () => get<Metrics>(`/accounts/${account.id}/r2/metrics`));
  const usage = useApi(['r2-usage', account.id], async () => latestUsage(await storageRows(account.id, 7)));
  const requests = useApi(['r2-requests', account.id], () => requestTypes(account.id));
  const standard = sizeOf(metrics.data?.standard), archived = sizeOf(metrics.data?.infrequentAccess);
  const shown = query.data?.filter((b) => b.name.includes(text.trim().toLowerCase())) ?? [];
  const create = <Button kind="primary" onClick={() => setCreating(true)}><Plus size={15} /> Create bucket</Button>;
  return (
    <Page title="R2 buckets" actions={create}>
      <div className="tiles">
        <Figure
          icon={HardDrive} label="Storage used" error={metrics.error} value={metrics.data && bytes(standard + archived)}
          note={archived ? <><span className="s-share" aria-hidden><i style={{ flexGrow: standard }} /><i style={{ flexGrow: archived }} /></span><span className="legend"><span><i style={{ background: 'var(--series-1)' }} />{bytes(standard)} standard</span><span><i style={{ background: 'var(--series-2)' }} />{bytes(archived)} infrequent access</span></span></> : 'In all buckets'}
        />
        <Figure icon={Files} label="Files" error={metrics.error} value={metrics.data && num((metrics.data.standard?.published?.objects ?? 0) + (metrics.data.infrequentAccess?.published?.objects ?? 0))} note="In all buckets" />
        <Figure icon={Activity} label="Requests" error={requests.error} value={requests.data && num(total(requests.data))} note="Last 30 days" />
      </div>
      <Card
        title={<Segmented label="Where data is stored" value={jurisdiction} onChange={setJurisdiction} options={[['default', 'Global'], ['eu', 'EU'], ['us', 'US'], ['fedramp', 'FedRAMP'], ['fedramp-high', 'FedRAMP High']]} />}
        actions={((query.data?.length ?? 0) > 8 || text) && <SearchBox value={text} onChange={setText} placeholder="Filter buckets" />}
      >
        <Async query={query} rows={5} needs={NEEDS}>
          {(list) => !list.length ? (
            <Empty title={jurisdiction === 'default' ? 'No buckets yet' : `No buckets that stay in ${JURISDICTIONS[jurisdiction]}`} action={create}>Buckets store files of any size, without fees for downloads.</Empty>
          ) : !shown.length ? <Empty title={`No bucket is named like “${text}”`} /> : (
            <>
              <div className="table-wrap"><table>
                <thead><tr><th>Name</th><th className="num">Storage used</th><th className="num">Files</th><th>Location</th><th>Storage class</th><th>Created</th><th><span className="sr">Actions</span></th></tr></thead>
                <tbody>{shown.map((b) => {
                  const u = usage.data?.get(usageName(b.name, jurisdiction))?.max;
                  return (
                    <tr key={b.name}>
                      <td><div className="cell"><button className="link" onClick={() => go('r2', b.name, jurisdiction)}>{b.name}</button></div></td>
                      <td className="num">{u ? bytes(u.payloadSize + u.metadataSize) : dash}</td>
                      <td className="num">{num(u?.objectCount)}</td>
                      <td className="muted">{locationName(b.location) ?? b.location ?? dash}</td>
                      <td className="muted">{classLabel(b.storage_class)}</td>
                      <td className="muted" title={dateTime(b.creation_date)}>{ago(b.creation_date)}</td>
                      <td className="end"><RowPin pin={{ name: b.name, to: ['r2', b.name, jurisdiction] }} pins={pins} /></td>
                    </tr>
                  );
                })}</tbody>
              </table></div>
              {(usage.error || list.length >= MAX_BUCKETS) && <div className="table-foot"><span className="break">{usage.error ? `Storage per bucket is not available: ${usage.error.message}` : `Only the first ${num(MAX_BUCKETS)} buckets were loaded.`}</span></div>}
            </>
          )}
        </Async>
      </Card>
      {creating && <CreateBucket path={path} account={account.id} onClose={() => setCreating(false)} onCreated={(where) => { setCreating(false); setJurisdiction(where); }} />}
    </Page>
  );
}

/** Choices for where to keep something. "eu!" is a guarantee, "weur" only a wish. */
export function PlaceOptions({ jurisdictions }: { jurisdictions: string[] }) {
  return (
    <>
      <option value="">Automatic</option>
      <optgroup label="Preferred region">{LOCATIONS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</optgroup>
      <optgroup label="Guaranteed jurisdiction">{jurisdictions.map((id) => <option key={id} value={`${id}!`}>{JURISDICTIONS[id]}</option>)}</optgroup>
    </>
  );
}
export const guaranteed = (place: string) => (place.endsWith('!') ? place.slice(0, -1) : undefined);

function CreateBucket({ path, account, onClose, onCreated }: { path: string; account: string; onClose: () => void; onCreated: (where: Jurisdiction) => void }) {
  const [form, setForm] = useState({ name: '', place: '', storage: 'Standard' });
  const jurisdiction = (guaranteed(form.place) ?? 'default') as Jurisdiction;
  const create = useAction(
    () => call({ method: 'POST', path, jurisdiction, body: { name: form.name, storageClass: form.storage, ...(form.place && jurisdiction === 'default' ? { locationHint: form.place } : {}) } }),
    { success: 'Bucket created', refresh: [['r2', account]], needs: NEEDS, onDone: () => onCreated(jurisdiction) },
  );
  return (
    <Dialog title="Create bucket" stay={create.isPending} onClose={() => { if (!create.isPending) onClose(); }} onSubmit={() => create.mutate()} footer={<><Button disabled={create.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={create.isPending} disabled={!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(form.name)}>Create bucket</Button></>}>
      <Field label="Name" hint="3 to 63 lowercase letters, numbers and hyphens. It cannot be changed later."><input className="mono" value={form.name} spellCheck={false} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
      <Field label="Location" hint={jurisdiction === 'default' ? 'Cloudflare picks a place near you unless you choose a region. It cannot be changed later.' : `Files are guaranteed to stay in this jurisdiction: ${JURISDICTIONS[jurisdiction]}. It cannot be changed later.`}>
        <select value={form.place} onChange={(e) => setForm({ ...form, place: e.target.value })}>
          <PlaceOptions jurisdictions={Object.keys(JURISDICTIONS)} />
        </select>
      </Field>
      <Field label="Storage class for new files" hint={form.storage === 'Standard' ? 'Best for files that are read often.' : 'Cheaper to store, but reading costs extra and files are billed for at least 30 days.'}>
        <select value={form.storage} onChange={(e) => setForm({ ...form, storage: e.target.value })}><option value="Standard">Standard</option><option value="InfrequentAccess">Infrequent access</option></select>
      </Field>
    </Dialog>
  );
}

/* ---------- One bucket ---------- */

interface Target {
  path: string;
  name: string;
  jurisdiction: string;
}

interface Job {
  id: string;
  status: string;
  prefixDelete?: { prefix: string; deletedObjects: number };
}

const isRunning = (j: Job) => j.status === 'ENQUEUED' || j.status === 'RUNNING';

/** Cloudflare deletes folders and whole buckets in the background. This starts such jobs and follows them. */
function useDeletions({ path, jurisdiction }: Target, onEnd: () => void) {
  const key = ['r2-jobs', path, jurisdiction];
  const [busy, setBusy] = useState(false);
  const mine = useRef(new Set<string>());
  const list = useApi(key, async () => (await call<{ jobs: Job[] }>({ path: `${path}/jobs`, jurisdiction, query: { jobType: 'prefixDelete', maxKeys: 1000 } })).result?.jobs ?? [], { poll: busy ? 2000 : undefined });
  const active = list.data?.filter(isRunning) ?? [];
  useEffect(() => {
    // A small job is over before it is looked at for the first time.
    const over = list.data?.filter((j) => mine.current.has(j.id) && !isRunning(j)) ?? [];
    for (const j of over) mine.current.delete(j.id);
    const done = over.filter((j) => j.status === 'COMPLETED');
    if (done.length) toast.ok(`${count(done.reduce((sum, j) => sum + (j.prefixDelete?.deletedObjects ?? 0), 0), 'file')} deleted`);
    if (over.length > done.length) toast.error('Cloudflare stopped before every file was deleted. Try again.');
    if (over.length || (busy && !active.length)) onEnd();
    setBusy(active.length > 0);
  }, [list.data]);
  const client = useQueryClient();
  const start = async (prefixes: string[]) => {
    const jobs: Job[] = [];
    try {
      for (const prefix of prefixes) jobs.push((await call<Job>({ method: 'POST', path: `${path}/jobs`, jurisdiction, body: { jobType: 'prefixDelete', prefix } })).result!);
    } finally {
      for (const j of jobs) mine.current.add(j.id);
      if (jobs.some(isRunning)) toast.ok('Deletion started');
      client.setQueryData<Job[]>(key, (old) => [...jobs, ...(old ?? [])]);
      await client.invalidateQueries({ queryKey: key });
    }
  };
  return { active, start };
}
type Deletions = ReturnType<typeof useDeletions>;

interface CustomDomain {
  domain: string;
  enabled: boolean;
  minTLS?: string;
  ciphers?: string[];
  zoneName?: string;
  status: { ownership: string; ssl: string };
}

/** Where the bucket can be reached from the internet. */
function useAddresses({ path, jurisdiction }: Target) {
  const managedKey = ['r2-public', path, jurisdiction], customKey = ['r2-domains', path, jurisdiction];
  const managed = useApi(managedKey, async () => (await call<{ domain: string; enabled: boolean }>({ path: `${path}/domains/managed`, jurisdiction })).result!);
  const loadCustom = async () => (await call<{ domains: CustomDomain[] }>({ path: `${path}/domains/custom`, jurisdiction })).result?.domains ?? [];
  const custom = useApi(customKey, loadCustom);
  const live = custom.data?.find((d) => d.enabled && d.status?.ownership === 'active' && d.status.ssl === 'active');
  return { managed, managedKey, custom, customKey, loadCustom, host: live?.domain ?? (managed.data?.enabled ? managed.data.domain : undefined), known: !!managed.data && !!custom.data };
}
type Addresses = ReturnType<typeof useAddresses>;

function BucketView({ name, jurisdiction }: { name: string; jurisdiction: string }) {
  const account = useAccount();
  const client = useQueryClient();
  const path = `/accounts/${account.id}/r2/buckets/${enc(name)}`;
  const target = { path, name, jurisdiction };
  const [, , , at] = useRoute();
  const tab = TABS.find(([id]) => id === at)?.[0] ?? 'files';
  const info = useApi(['r2-bucket', path, jurisdiction], async () => (await call<Bucket>({ path, jurisdiction })).result!);
  const usage = useApi(['r2-usage', account.id], async () => latestUsage(await storageRows(account.id, 7)));
  const objectsKey = ['r2-objects', path, jurisdiction];
  const refresh = () => client.invalidateQueries({ queryKey: objectsKey });
  const addresses = useAddresses(target);
  const deletions = useDeletions(target, refresh);
  const [prefix, setPrefix] = useState('');
  const transfers = useTransfers(target, prefix, refresh);

  const now = usage.data?.get(usageName(name, jurisdiction))?.max;
  return (
    <Page
      title={name}
      back={{ label: 'R2 buckets', onClick: () => go('r2') }}
      part={TABS.find(([id]) => id === at)?.[1]}
      sub={
        <div className="row wrap">
          {now && <span className="stat-pill"><HardDrive size={13} /> Storage <b>{bytes(now.payloadSize + now.metadataSize)}</b></span>}
          {now && <span className="stat-pill"><Files size={13} /> Files <b>{num(now.objectCount)}</b></span>}
          {addresses.known && <span className="stat-pill"><Globe size={13} /> <b>{addresses.host ? 'Public' : 'Private'}</b></span>}
          {info.data && <span>{[JURISDICTIONS[jurisdiction] ?? locationName(info.data.location), classLabel(info.data.storage_class)].filter(Boolean).join(', ')}</span>}
        </div>
      }
      actions={<><Button disabled={!!transfers.looking} onClick={transfers.uploadFolder}><FolderUp size={15} /> Upload folder</Button><Button kind="primary" busy={transfers.looking === 'up'} onClick={transfers.upload}>{transfers.looking !== 'up' && <Upload size={15} />} Upload files</Button></>}
    >
      <Tabs value={tab} onChange={(t) => go('r2', name, jurisdiction, t)} tabs={TABS} />
      <TransferCards target={target} transfers={transfers} />
      {deletions.active.map((j) => (
        <div className="note-box" key={j.id} role="status"><Trash2 size={15} /><span className="break">Deleting everything {j.prefixDelete?.prefix ? <>in <span className="mono">{j.prefixDelete.prefix}</span></> : 'in this bucket'}. {num(j.prefixDelete?.deletedObjects)} files deleted so far. This continues if you close the app.</span></div>
      ))}
      {tab === 'usage' ? <Usage name={name} jurisdiction={jurisdiction} /> : tab === 'settings' ? <BucketSettings target={target} addresses={addresses} deletions={deletions} account={account.id} /> : (
        <DropZone to={`${name}/${prefix}`} onDrop={transfers.drop}>
          <FileList target={target} listKey={objectsKey} prefix={prefix} onPrefix={setPrefix} host={addresses.host} deletions={deletions} transfers={transfers} />
        </DropZone>
      )}
      <TransferQuestion target={target} prefix={prefix} host={addresses.host} transfers={transfers} />
    </Page>
  );
}

/* ---------- Files ---------- */

interface Listing {
  objects: StoredObject[];
  folders: string[];
  cursor?: string;
}

interface StoredObject extends R2Object {
  http_metadata?: { contentType?: string; cacheControl?: string; contentDisposition?: string; contentEncoding?: string; contentLanguage?: string; cacheExpiry?: string };
  custom_metadata?: Record<string, string>;
}

/** Checkbox that can also show that only some items are selected. */
export function Check({ label, checked, some, onChange }: { label: string; checked: boolean; some?: boolean; onChange: () => void }) {
  return <input type="checkbox" aria-label={label} checked={checked} ref={(el) => { if (el) el.indeterminate = !!some && !checked; }} onChange={onChange} />;
}

async function saveFile({ key, http_metadata }: StoredObject, { path, jurisdiction }: Target) {
  if (isPacked(http_metadata?.contentEncoding) && !(await ask({ title: 'Download this file?', body: 'It is stored compressed, and may be saved unpacked. Then the file on this computer is not the same as in the bucket.', action: 'Download', safe: true }))) return;
  await saveAs({ path: `${path}/objects/${enc(key)}`, jurisdiction }, key.split('/').pop() || 'file', `${NEEDS} Read`);
}

const count = (n: number, one: string) => `${num(n)} ${one}${n === 1 ? '' : 's'}`;

function FileList({ target, listKey, prefix, onPrefix, host, deletions, transfers }: { target: Target; listKey: string[]; prefix: string; onPrefix: (prefix: string) => void; host?: string; deletions: Deletions; transfers: Transfers }) {
  const { path, name, jurisdiction } = target;
  const client = useQueryClient();
  const [search, setSearch] = useState('');
  const [pages, setPages] = useState(1);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [details, setDetails] = useState<StoredObject | null>(null);
  const [folder, setFolder] = useState<string | null>(null);

  const query = useApi([...listKey, prefix + search, prefix, pages], async (): Promise<Listing> => {
    const out: Listing = { objects: [], folders: [] };
    for (let i = 0; i < pages; i++) {
      const res = await call<StoredObject[]>({ path: `${path}/objects`, jurisdiction, query: { per_page: 500, delimiter: '/', prefix: prefix + search, cursor: out.cursor } });
      out.objects.push(...(res.result ?? []));
      out.folders.push(...(res.resultInfo?.delimited ?? []));
      out.cursor = res.resultInfo?.is_truncated ? res.resultInfo.cursor : undefined;
      if (!out.cursor) break;
    }
    return out;
  }, { keep: true });

  const open = (p: string) => { onPrefix(p); setSearch(''); setPages(1); setPicked(new Set()); };
  const pins = usePins(useAccount().id), here = ['r2', name, jurisdiction];
  useWanted(FOLDERS, open);
  useWanted(OBJECTS, async (key) => {
    open(key.slice(0, key.lastIndexOf('/') + 1));
    const found = (await call<StoredObject[]>({ path: `${path}/objects`, jurisdiction, query: { per_page: 1, prefix: key } })).result?.[0];
    if (found?.key !== key) throw new Error('This file is not in the bucket any more.');
    setDetails(found);
  });
  const remove = useAction(async ({ files, folders }: { files: string[]; folders: string[] }) => {
    let failed = 0;
    const reasons = new Set<string>();
    try {
      if (files.length === 1) await call({ method: 'DELETE', path: `${path}/objects/${enc(files[0])}`, jurisdiction });
      else {
        for (let i = 0; i < files.length; i += 1000) {
          try {
            await call({ method: 'DELETE', path: `${path}/objects`, jurisdiction, body: files.slice(i, i + 1000) });
          } catch (e) {
            // Status 200 with errors means that only some files of the batch are left.
            if (!(e instanceof CfError) || e.status !== 200) throw e;
            failed += e.errors.length;
            for (const { message } of e.errors) reasons.add(message);
          }
        }
      }
      if (folders.length) await deletions.start(folders);
    } finally {
      setPicked(new Set());
      await client.invalidateQueries({ queryKey: listKey });
    }
    if (failed) throw new Error(`${count(failed, 'file')} could not be deleted. ${[...reasons].join(' ')}`);
    if (files.length) toast.ok(files.length === 1 ? 'File deleted' : `${num(files.length)} files deleted`);
  }, { needs: NEEDS, onDone: ({ files }) => setDetails((now) => (now && files.includes(now.key) ? null : now)) });

  const askRemove = async (files: string[], folders: string[]) => {
    const what = [files.length && count(files.length, 'file'), folders.length && count(folders.length, 'folder')].filter(Boolean).join(' and ');
    const single = files.length === 1 && !folders.length;
    const yes = await ask({
      title: single ? 'Delete this file?' : `Delete ${what}?`,
      body: <>{(single || folders.length > 0) && <div className="mono break">{[...folders, ...(single ? files : [])].slice(0, 6).map((k) => <div key={k}>{k}</div>)}{folders.length > 6 && <div>and {folders.length - 6} more</div>}</div>}<p style={{ marginTop: single || folders.length ? 8 : 0 }}>{folders.length ? 'Everything inside a folder is deleted with it. ' : ''}This cannot be undone.</p></>,
      action: single ? 'Delete file' : 'Delete',
      typeToConfirm: folders.length ? 'delete' : undefined,
    });
    if (yes) remove.mutate({ files, folders });
  };

  const crumbs = prefix.split('/').slice(0, -1);
  const toggle = (k: string) => setPicked((old) => { const next = new Set(old); if (!next.delete(k)) next.add(k); return next; });
  const files = query.data?.objects.filter((o) => picked.has(o.key)).map((o) => o.key) ?? [];
  const folders = query.data?.folders.filter((f) => picked.has(f)) ?? [];
  const chosen = files.length + folders.length;
  return (
    <Card
      title={
        <nav className="path" aria-label="Folder">
          <button onClick={() => open('')}>{name}</button>
          {crumbs.map((c, i) => <span key={i}>/<button onClick={() => open(crumbs.slice(0, i + 1).join('/') + '/')}>{c || '(empty)'}</button></span>)}
        </nav>
      }
      actions={chosen ? (
        <>
          <span className="muted small">{num(chosen)} selected</span>
          <Button onClick={() => setPicked(new Set())}>Clear</Button>
          <Button busy={transfers.looking === 'down'} onClick={() => transfers.download((query.data?.objects ?? []).filter((o) => picked.has(o.key)).map((o) => ({ key: o.key, size: o.size, rare: o.storage_class === 'InfrequentAccess', packed: isPacked(o.http_metadata?.contentEncoding) })), folders)}>{transfers.looking !== 'down' && <Download size={14} />} Download selected</Button>
          <Button kind="danger" busy={remove.isPending} onClick={() => askRemove(files, folders)}><Trash2 size={14} /> Delete selected</Button>
        </>
      ) : (
        <>
          <SearchBox value={search} onChange={(v) => { setSearch(v); setPages(1); setPicked(new Set()); }} placeholder="Names that start with" />
          <Button onClick={() => setFolder('')}><FolderPlus size={14} /> New folder</Button>
        </>
      )}
    >
      <Async query={query} rows={8} needs={NEEDS}>
        {({ objects, folders: dirs, cursor }) => !objects.length && !dirs.length ? (
          search ? <Empty title={`No name here starts with “${search}”`} /> : <Empty title={prefix ? 'This folder is empty' : 'This bucket is empty'} action={<Button busy={transfers.looking === 'up'} onClick={transfers.upload}>{transfers.looking !== 'up' && <Upload size={14} />} Upload files</Button>}>{prefix && 'A folder exists as long as there are files in it. '}You can also drop files and folders here.</Empty>
        ) : (
          <>
            <div className="table-wrap s-files"><table>
              <thead><tr><th className="s-check"><Check label="Select all" checked={chosen === objects.length + dirs.length} some={chosen > 0} onChange={() => setPicked(chosen === objects.length + dirs.length ? new Set() : new Set([...dirs, ...objects.map((o) => o.key)]))} /></th><th>Name</th><th className="num">Size</th><th>Type</th><th>Changed</th><th><span className="sr">Actions</span></th></tr></thead>
              <tbody>
                {dirs.map((f) => (
                  <tr key={f}>
                    <td className="s-check"><Check label={`Select ${f}`} checked={picked.has(f)} onChange={() => toggle(f)} /></td>
                    <td colSpan={4}><button className="link s-name" onClick={() => open(f)}><Folder size={15} color="var(--accent)" /><span className="cell">{visible(nameInside(f, prefix).replace(/\/$/, '')) || '(empty)'}</span></button></td>
                    <td className="end"><RowPin pin={{ name: visible(f), to: here, note: 'Folder', row: { list: FOLDERS, id: f } }} pins={pins} /><IconButton label={`Download folder ${f}`} title="Download folder" disabled={!!transfers.looking} onClick={() => transfers.download([], [f])}><Download size={14} /></IconButton><IconButton label={`Delete folder ${f}`} title="Delete folder" danger onClick={() => askRemove([], [f])}><Trash2 size={14} /></IconButton></td>
                  </tr>
                ))}
                {objects.map((o) => {
                  const url = host && publicUrl(host, o.key);
                  return (
                    <tr key={o.key}>
                      <td className="s-check"><Check label={`Select ${o.key}`} checked={picked.has(o.key)} onChange={() => toggle(o.key)} /></td>
                      <td><button className="link s-name" title={visible(o.key)} onClick={() => setDetails(o)}><File size={15} className="faint" /><span className="cell">{visible(nameInside(o.key, prefix) || o.key)}</span></button></td>
                      <td className="num">{bytes(o.size)}</td>
                      <td className="muted"><div className="cell s-type">{o.http_metadata?.contentType ?? dash}</div></td>
                      <td className="muted" title={dateTime(o.last_modified)}>{ago(o.last_modified)}</td>
                      <td className="end">
                        <RowPin pin={{ name: visible(o.key), to: here, note: 'File', row: { list: OBJECTS, id: o.key } }} pins={pins} />
                        {url && <IconButton label={`Copy public link of ${o.key}`} title="Copy public link" onClick={() => copy(url, 'Link copied')}><Link2 size={14} /></IconButton>}
                        <IconButton label={`Download ${o.key}`} title="Download" onClick={() => saveFile(o, target)}><Download size={14} /></IconButton>
                        <IconButton label={`Delete file ${o.key}`} title="Delete file" danger onClick={() => askRemove([o.key], [])}><Trash2 size={14} /></IconButton>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table></div>
            {cursor && <div className="table-foot"><span>{num(objects.length + dirs.length)} shown</span><Button onClick={() => setPages(pages + 1)}>Show more</Button></div>}
          </>
        )}
      </Async>
      {details && <FileDetails object={details} target={target} host={host} onClose={() => setDetails(null)} onDelete={() => askRemove([details.key], [])} />}
      {folder !== null && (
        <Dialog title="New folder" onClose={() => setFolder(null)} onSubmit={() => { const f = folder.trim().replace(/^\/+|\/+$/g, ''); if (f) { open(`${prefix}${f}/`); setFolder(null); } }} footer={<><Button onClick={() => setFolder(null)}>Cancel</Button><Button type="submit" kind="primary" disabled={!folder.replace(/[\s/]/g, '')}>Open folder</Button></>}>
          <Field label="Name" hint="R2 keeps folders only as part of file names, so this one appears once you upload a file into it."><input value={folder} spellCheck={false} onChange={(e) => setFolder(e.target.value)} /></Field>
        </Dialog>
      )}
    </Card>
  );
}

const PREVIEW_LIMIT = 200_000;
const isText = (o: StoredObject) => /^text\/|json|xml|javascript|yaml|toml/.test(o.http_metadata?.contentType ?? '') || /\.(txt|md|csv|tsv|json|js|ts|css|html?|xml|svg|ya?ml|toml|ini|log|sql)$/i.test(o.key);

function FileDetails({ object: o, target, host, onClose, onDelete }: { object: StoredObject; target: Target; host?: string; onClose: () => void; onDelete: () => void }) {
  const { path, jurisdiction } = target, file = `${path}/objects/${enc(o.key)}`;
  const readable = isText(o) && o.size > 0 && o.size <= PREVIEW_LIMIT && !o.http_metadata?.contentEncoding;
  const preview = useApi(['r2-preview', file, jurisdiction, o.etag], async () => (await call({ path: file, jurisdiction, raw: true })).text ?? null, { enabled: readable });
  const url = host && publicUrl(host, o.key);
  const meta = o.http_metadata ?? {};
  const rows: [string, ReactNode][] = [
    ['Size', `${bytes(o.size)}${o.size >= 1000 ? ` (${o.size.toLocaleString('en-US')} bytes)` : ''}`], ['Type', meta.contentType], ['Changed', dateTime(o.last_modified)], ['Storage class', classLabel(o.storage_class)],
    ['ETag', o.etag && <span className="mono">{o.etag}</span>], ['Cache-Control', meta.cacheControl], ['Content-Disposition', meta.contentDisposition], ['Content-Encoding', meta.contentEncoding], ['Content-Language', meta.contentLanguage],
    ...Object.entries(o.custom_metadata ?? {}).map(([k, v]): [string, ReactNode] => [k, v]),
  ];
  return (
    <Dialog
      wide title={visible(o.key.split('/').pop() || o.key)} onClose={onClose}
      footer={
        <>
          <Button kind="danger" className="left" onClick={onDelete}><Trash2 size={14} /> Delete file</Button>
          {url && <Button onClick={() => bridge.openExternal(url)}>Open <ExternalLink size={13} /></Button>}
          <Button kind="primary" onClick={() => saveFile(o, target)}><Download size={14} /> Download</Button>
        </>
      }
    >
      <dl className="kv-list s-facts">
        <dt>Key</dt><dd className="row"><span className="mono break grow">{visible(o.key)}</span><CopyButton text={o.key} label="Copy key" /></dd>
        {url && <><dt>Public link</dt><dd className="row"><span className="mono break grow">{url}</span><CopyButton text={url} label="Copy public link" /></dd></>}
        {rows.filter(([, v]) => v).map(([label, value]) => <div key={label} style={{ display: 'contents' }}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      {readable && <Async query={preview} rows={3} bare>{(text) => text === null ? <p className="muted">There is no preview, because this file is not text.</p> : <div className="inset s-code"><pre>{text}</pre></div>}</Async>}
    </Dialog>
  );
}

/* ---------- Usage ---------- */

function Usage({ name, jurisdiction }: { name: string; jurisdiction: string }) {
  const account = useAccount();
  const bucket = usageName(name, jurisdiction);
  const storage = useApi(['r2-usage', account.id, bucket], () => storageRows(account.id, 30, bucket));
  const requests = useApi(['r2-requests', account.id, bucket], () => requestTypes(account.id, bucket));
  const now = storage.data && [...latestUsage(storage.data).values()][0]?.max;
  const days = dailyStorage(storage.data ?? []);
  const figure = (value?: string) => (storage.data ? (value ?? dash) : undefined);
  return (
    <>
      <StaleNote query={storage.error ? storage : requests} bare />
      <div className="tiles">
        <Figure icon={HardDrive} label="Storage used" error={storage.error} value={figure(now && bytes(now.payloadSize + now.metadataSize))} note={storage.data && !now ? 'No figures yet' : 'Latest reading'} />
        <Figure icon={Files} label="Files" error={storage.error} value={figure(now && num(now.objectCount))} note={storage.data && !now ? 'No figures yet' : 'Latest reading'} />
        <Figure icon={Upload} label="Unfinished uploads" error={storage.error} value={figure(now && num(now.uploadCount))} note="Large files that are still arriving" />
        <Figure icon={Activity} label="Requests" error={requests.error} value={requests.data && num(total(requests.data))} note="Last 30 days" />
      </div>
      {days.length > 1 && <LineChart title="Storage used, last 30 days" format={bytes} labels={days.map((d) => new Date(`${d.day}T00:00:00Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' }))} series={[{ name: 'Storage used', values: days.map((d) => d.bytes) }]} />}
      {requests.data && <BarList title="Requests by type, last 30 days" items={requests.data.slice(0, 12)} empty="Nothing used this bucket in the last 30 days." />}
    </>
  );
}

/* ---------- Settings ---------- */

function BucketSettings({ target, addresses, deletions, account }: { target: Target; addresses: Addresses; deletions: Deletions; account: string }) {
  const { path, name, jurisdiction } = target;
  const removeBucket = useAction(() => call({ method: 'DELETE', path, jurisdiction }), { success: `${name} deleted`, refresh: [['r2', account]], needs: NEEDS, onDone: () => leave(['r2', name, jurisdiction], 'r2') });
  const empty = useAction(() => deletions.start(['']), { needs: NEEDS });
  return (
    <>
      <PublicAccess target={target} addresses={addresses} />
      <Domains target={target} addresses={addresses} />
      <Lifecycle target={target} />
      <Cors target={target} />
      <Locks target={target} />
      <Events target={target} />
      <DataCatalog target={target} />
      <UnfinishedUploads target={target} />
      <Card>
        <div className="setting">
          <div className="grow"><h3>Delete every file</h3><p>The bucket and its settings stay.</p></div>
          <Button kind="danger" busy={empty.isPending} disabled={deletions.active.some((j) => !j.prefixDelete?.prefix)} onClick={async () => {
            if (await ask({ title: `Delete every file in ${name}?`, body: 'Cloudflare deletes all files in the background. This cannot be stopped or undone. Data catalog tables in this bucket are lost as well.', action: 'Delete every file', typeToConfirm: name })) empty.mutate();
          }}>Empty bucket</Button>
        </div>
        <div className="setting">
          <div className="grow"><h3>Delete this bucket</h3><p>Cloudflare only deletes buckets that are empty and have no event notifications.</p></div>
          <Button kind="danger" busy={removeBucket.isPending} onClick={async () => {
            if (await ask({ title: `Delete ${name}?`, body: 'The bucket, its settings and its public addresses are deleted. Empty it first if it still holds files.', action: 'Delete bucket', typeToConfirm: name })) removeBucket.mutate();
          }}>Delete bucket</Button>
        </div>
      </Card>
    </>
  );
}

const publicWarning = (name: string) => `Anyone with the address can download every file in ${name}.`;

function PublicAccess({ target: { path, name, jurisdiction }, addresses: { managed, managedKey } }: { target: Target; addresses: Addresses }) {
  const toggle = useAction((enabled: boolean) => call({ method: 'PUT', path: `${path}/domains/managed`, jurisdiction, body: { enabled } }), { success: (on) => (on ? 'The bucket is now public' : 'The r2.dev address is off'), refresh: [managedKey], needs: NEEDS });
  return (
    <Card>
      <div className="setting">
        <div className="grow">
          <h3>Public r2.dev address</h3>
          <p className="break">{managed.error ? managed.error.message : managed.data?.enabled ? `https://${managed.data.domain}` : 'Off. Cloudflare limits the speed of this address, so use a custom domain for a real site.'}</p>
        </div>
        {managed.data?.enabled && <CopyButton text={`https://${managed.data.domain}`} label="Copy address" />}
        <Switch label="Public r2.dev address" checked={managed.data?.enabled ?? false} disabled={!managed.data || toggle.isPending} onChange={async (on) => {
          if (!on || (await ask({ title: 'Make this bucket public?', body: publicWarning(name), action: 'Make public' }))) toggle.mutate(on);
        }} />
      </div>
    </Card>
  );
}

const TLS = ['1.0', '1.1', '1.2', '1.3'];

function domainState(d: CustomDomain): [status: string, label?: string] {
  if (!d.enabled) return ['disabled', 'Off'];
  const { ownership = 'unknown', ssl = 'unknown' } = d.status ?? {};
  if (ownership !== 'active') return [ownership, ownership === 'pending' ? 'Checking the domain' : undefined];
  return ssl === 'active' ? ['active'] : [ssl, ssl === 'pending' || ssl === 'initializing' ? 'Waiting for certificate' : `Certificate: ${ssl}`];
}

function Domains({ target: { path, name, jurisdiction }, addresses: { custom, customKey, loadCustom } }: { target: Target; addresses: Addresses }) {
  const zones = useZones();
  const [adding, setAdding] = useState<{ domain: string; minTLS: string } | null>(null);
  const waiting = custom.data?.some((d) => ['pending', 'initializing'].some((s) => d.status?.ownership === s || d.status?.ssl === s));
  useApi([...customKey, 'poll'], async () => { await custom.refetch(); return true; }, { enabled: !!waiting, poll: 10_000 });
  const zone = adding && zones.data && zoneOf(adding.domain, zones.data);
  const add = useAction(() => call({ method: 'POST', path: `${path}/domains/custom`, jurisdiction, body: { domain: adding!.domain.trim().toLowerCase(), zoneId: zone!.id, enabled: true, minTLS: adding!.minTLS } }), { success: 'Domain added', refresh: [customKey], needs: NEEDS, onDone: () => setAdding(null) });
  // This replaces the domain's settings, so the ones that stay are read again and sent along.
  const change = useAction(async ({ domain, ...edit }: { domain: string; enabled?: boolean; minTLS?: string }) => {
    const now = (await loadCustom()).find((d) => d.domain === domain);
    if (!now) throw new Error(`${domain} no longer belongs to this bucket.`);
    const { enabled, minTLS, ciphers } = { ...now, ...edit };
    return call({ method: 'PUT', path: `${path}/domains/custom/${enc(domain)}`, jurisdiction, body: { enabled, ...(minTLS ? { minTLS } : {}), ...(ciphers?.length ? { ciphers } : {}) } });
  }, { success: 'Changes saved', refresh: [customKey], needs: NEEDS });
  const remove = useAction((d: CustomDomain) => call({ method: 'DELETE', path: `${path}/domains/custom/${enc(d.domain)}`, jurisdiction }), { success: 'Domain removed', refresh: [customKey], needs: NEEDS });
  return (
    <Card title="Custom domains" actions={<Button onClick={() => setAdding({ domain: '', minTLS: '1.2' })}><Plus size={14} /> Add domain</Button>}>
      <Async query={custom} rows={2} needs={NEEDS}>
        {(list) => !list.length ? <p className="muted s-none">Serve the files of this bucket from your own domain, with Cloudflare's cache in front of it.</p> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Domain</th><th>Status</th><th>Oldest TLS version</th><th>Public</th><th><span className="sr">Actions</span></th></tr></thead>
            <tbody>{list.map((d) => {
              const [status, label] = domainState(d);
              return (
                <tr key={d.domain}>
                  <td><div className="cell"><button className="link" onClick={() => bridge.openExternal(`https://${d.domain}`)}>{d.domain}</button></div></td>
                  <td><Badge status={status} label={label} /></td>
                  <td><select aria-label={`Oldest TLS version for ${d.domain}`} value={d.minTLS ?? '1.0'} disabled={change.isPending} onChange={(e) => change.mutate({ domain: d.domain, minTLS: e.target.value })}>{TLS.map((v) => <option key={v}>{v}</option>)}</select></td>
                  <td><Switch label={`Public on ${d.domain}`} checked={d.enabled} disabled={change.isPending} onChange={async (on) => {
                    if (await ask(on ? { title: `Turn on ${d.domain}?`, body: publicWarning(name), action: 'Turn on' } : { title: `Turn off ${d.domain}?`, body: 'Files can no longer be opened on this domain. Copies in the cache stay until they expire.', action: 'Turn off' })) change.mutate({ domain: d.domain, enabled: on });
                  }} /></td>
                  <td className="end"><IconButton label={`Remove ${d.domain}`} danger onClick={async () => { if (await ask({ title: `Remove ${d.domain}?`, body: 'Files can no longer be opened on this domain, and its DNS record is removed. Copies in the cache stay until they expire.', action: 'Remove domain' })) remove.mutate(d); }}><Trash2 size={14} /></IconButton></td>
                </tr>
              );
            })}</tbody>
          </table></div>
        )}
      </Async>
      {adding && (
        <Dialog title="Add custom domain" stay={add.isPending} onClose={() => { if (!add.isPending) setAdding(null); }} onSubmit={() => zone && add.mutate()} footer={<><Button disabled={add.isPending} onClick={() => setAdding(null)}>Cancel</Button><Button type="submit" kind="primary" busy={add.isPending} disabled={!zone}>Add domain</Button></>}>
          <p className="muted">{publicWarning(name)} Cloudflare adds the DNS record for you.</p>
          <Field label="Domain" hint={zones.error ? `Could not load your domains: ${zones.error.message}` : zone ? `Part of ${zone.name}` : 'Use one of your domains on this account, or a name below it.'}><input value={adding.domain} placeholder="files.example.com" spellCheck={false} onChange={(e) => setAdding({ ...adding, domain: e.target.value })} /></Field>
          <Field label="Oldest TLS version to accept"><select value={adding.minTLS} onChange={(e) => setAdding({ ...adding, minTLS: e.target.value })}>{TLS.map((v) => <option key={v}>{v}</option>)}</select></Field>
        </Dialog>
      )}
    </Card>
  );
}

/** Cloudflare answers 404 when a bucket has no configuration of this kind. */
async function optional<T>(path: string, jurisdiction: string): Promise<T | null> {
  try {
    return (await call<T>({ path, jurisdiction })).result ?? null;
  } catch (e) {
    if (e instanceof CfError && e.status === 404) return null;
    throw e;
  }
}

/** Rules that Cloudflare only stores as a complete list. Every change starts from the list as it is now. */
function useRules<T extends { id: string; enabled: boolean }>({ path, jurisdiction }: Target, kind: 'lifecycle' | 'lock') {
  const key = ['r2-rules', path, jurisdiction, kind];
  const load = async () => (await optional<{ rules?: T[] }>(`${path}/${kind}`, jurisdiction))?.rules ?? [];
  const query = useApi(key, load);
  const change = useAction(async ({ edit }: { edit: (rules: T[]) => T[]; done: string }) => call({ method: 'PUT', path: `${path}/${kind}`, jurisdiction, body: { rules: edit(await load()) } }), { success: (v) => v.done, refresh: [key], needs: NEEDS });
  const add = (rule: T) => change.mutateAsync({ done: kind === 'lock' ? 'Lock added' : 'Rule added', edit: (rules) => {
    if (rules.some((r) => r.id === rule.id)) throw new Error(`There is already a ${kind === 'lock' ? 'lock' : 'rule'} with this name.`);
    return [...rules, rule];
  } });
  const turn = (id: string, enabled: boolean) => change.mutate({ done: `${kind === 'lock' ? 'Lock' : 'Rule'} turned ${enabled ? 'on' : 'off'}`, edit: (rules) => {
    if (!rules.some((r) => r.id === id)) throw new Error(`This ${kind === 'lock' ? 'lock' : 'rule'} was removed in the meantime.`);
    return rules.map((r) => (r.id === id ? { ...r, enabled } : r));
  } });
  return { query, change, add, turn };
}

const place = (prefix?: string) => (prefix ? <span className="mono">{prefix}</span> : 'All files');

const EFFECTS: Record<LifecycleEffect, string> = { delete: 'Delete files', archive: 'Move files to infrequent access', abort: 'Drop unfinished uploads' };

function Lifecycle({ target }: { target: Target }) {
  const { query, change, add, turn } = useRules<LifecycleRule>(target, 'lifecycle');
  const [form, setForm] = useState<{ name: string; prefix: string; effect: LifecycleEffect; days: string } | null>(null);
  const days = Number(form?.days);
  const ready = !!form && Number.isInteger(days) && days > 0;
  const warn = (where: string | undefined, effect: string, action: string) => ask({ title: 'Delete files automatically?', body: <>{effect}. This applies to {where ? <>every file that starts with <span className="mono">{where}</span></> : <>every file in {target.name}</>}, including files that are there now. Deleted files cannot be brought back.</>, action });
  const submit = async () => {
    if (!form || !ready) return;
    const suggested = `${EFFECTS[form.effect]} after ${days} ${days === 1 ? 'day' : 'days'}${form.prefix ? ` in ${form.prefix}` : ''}`;
    const rule = lifecycleRule(form.name.trim() || suggested, form.prefix, form.effect, days);
    if (form.effect === 'delete' && !(await warn(form.prefix, lifecycleEffects(rule)[0], 'Add rule'))) return;
    await add(rule).then(() => setForm(null), () => undefined);
  };
  return (
    <Card title="Lifecycle rules" actions={<Button disabled={!query.data} onClick={() => setForm({ name: '', prefix: '', effect: 'delete', days: '30' })}><Plus size={14} /> Add rule</Button>}>
      <Async query={query} rows={2} needs={NEEDS}>
        {(rules) => !rules.length ? <p className="muted s-none">Delete old files, or move them to cheaper storage, without doing it by hand.</p> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Rule</th><th>What it does</th><th>Applies to</th><th>On</th><th><span className="sr">Actions</span></th></tr></thead>
            <tbody>{rules.map((r) => {
              const effects = lifecycleEffects(r);
              return (
                <tr key={r.id}>
                  <td><div className="cell" title={r.id}>{r.id}</div></td>
                  <td>{effects.length ? effects.map((e) => <div key={e}>{e}</div>) : dash}</td>
                  <td><div className="cell">{place(r.conditions?.prefix)}</div></td>
                  <td><Switch label={`Rule ${r.id}`} checked={r.enabled} disabled={change.isPending} onChange={async (on) => {
                    if (on && r.deleteObjectsTransition && !(await warn(r.conditions?.prefix, effects[0], 'Turn on rule'))) return;
                    turn(r.id, on);
                  }} /></td>
                  <td className="end"><IconButton label={`Remove rule ${r.id}`} danger onClick={async () => { if (await ask({ title: 'Remove this rule?', body: `“${r.id}” stops working. Files that are already gone do not come back.`, action: 'Remove rule' })) change.mutate({ done: 'Rule removed', edit: (all) => all.filter((x) => x.id !== r.id) }); }}><Trash2 size={14} /></IconButton></td>
                </tr>
              );
            })}</tbody>
          </table></div>
        )}
      </Async>
      {form && (
        <Dialog title="Add lifecycle rule" stay={change.isPending} onClose={() => { if (!change.isPending) setForm(null); }} onSubmit={submit} footer={<><Button disabled={change.isPending} onClick={() => setForm(null)}>Cancel</Button><Button type="submit" kind="primary" busy={change.isPending} disabled={!ready}>Add rule</Button></>}>
          <div className="cols">
            <Field label="What to do"><select value={form.effect} onChange={(e) => setForm({ ...form, effect: e.target.value as LifecycleEffect })}>{Object.entries(EFFECTS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field>
            <Field label="After this many days"><input inputMode="numeric" value={form.days} onChange={(e) => setForm({ ...form, days: e.target.value.trim() })} /></Field>
          </div>
          {form.effect === 'archive' && <p className="muted small">Moving a file counts as one paid operation, and reading it later costs extra.</p>}
          <Field label="Only names that start with (optional)" hint="Leave empty for every file in the bucket."><input className="mono" value={form.prefix} placeholder="logs/" spellCheck={false} onChange={(e) => setForm({ ...form, prefix: e.target.value })} /></Field>
          <Field label="Name (optional)"><input value={form.name} spellCheck={false} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
        </Dialog>
      )}
    </Card>
  );
}

function Locks({ target }: { target: Target }) {
  const { query, change, add, turn } = useRules<LockRule>(target, 'lock');
  const [form, setForm] = useState<{ prefix: string; mode: LockRule['condition']['type']; days: string; date: string } | null>(null);
  const days = Number(form?.days);
  const ready = !!form && (form.mode === 'Indefinite' || (form.mode === 'Age' ? Number.isInteger(days) && days > 0 : !Number.isNaN(Date.parse(form.date))));
  const submit = async () => {
    if (!form || !ready) return;
    const condition: LockRule['condition'] = form.mode === 'Age' ? { type: 'Age', maxAgeSeconds: days * 86_400 } : form.mode === 'Date' ? { type: 'Date', date: new Date(form.date).toISOString() } : { type: 'Indefinite' };
    const text = form.mode === 'Age' ? `for ${days} ${days === 1 ? 'day' : 'days'}` : form.mode === 'Date' ? `until ${form.date}` : 'for good';
    await add({ id: `Lock ${form.prefix || 'all files'} ${text}`, enabled: true, prefix: form.prefix, condition }).then(() => setForm(null), () => undefined);
  };
  return (
    <Card title="Locked files" actions={<Button disabled={!query.data} onClick={() => setForm({ prefix: '', mode: 'Age', days: '30', date: '' })}><Plus size={14} /> Add lock</Button>}>
      <Async query={query} rows={2} needs={NEEDS}>
        {(rules) => !rules.length ? <p className="muted s-none">Locked files cannot be deleted or overwritten by anyone until the lock ends.</p> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Lock</th><th>How long</th><th>Applies to</th><th>On</th><th><span className="sr">Actions</span></th></tr></thead>
            <tbody>{rules.map((r) => (
              <tr key={r.id}>
                <td><div className="cell" title={r.id}>{r.id}</div></td>
                <td>{lockText(r)}</td>
                <td><div className="cell">{place(r.prefix)}</div></td>
                <td><Switch label={`Lock ${r.id}`} checked={r.enabled} disabled={change.isPending} onChange={async (on) => {
                  if (!on && !(await ask({ title: 'Turn off this lock?', body: 'Files that it protects can be deleted and overwritten again.', action: 'Turn off lock' }))) return;
                  turn(r.id, on);
                }} /></td>
                <td className="end"><IconButton label={`Remove ${r.id}`} danger onClick={async () => { if (await ask({ title: 'Remove this lock?', body: 'Files that it protects can be deleted and overwritten again.', action: 'Remove lock' })) change.mutate({ done: 'Lock removed', edit: (all) => all.filter((x) => x.id !== r.id) }); }}><Trash2 size={14} /></IconButton></td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Async>
      {form && (
        <Dialog title="Add lock" stay={change.isPending} onClose={() => { if (!change.isPending) setForm(null); }} onSubmit={submit} footer={<><Button disabled={change.isPending} onClick={() => setForm(null)}>Cancel</Button><Button type="submit" kind="primary" busy={change.isPending} disabled={!ready}>Add lock</Button></>}>
          <p className="muted">Nobody can delete or overwrite the files while the lock lasts. You can remove the lock at any time.</p>
          <div className="cols">
            <Field label="How long"><select value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value as LockRule['condition']['type'] })}><option value="Age">Days after upload</option><option value="Date">Until a date</option><option value="Indefinite">Until I remove the lock</option></select></Field>
            {form.mode === 'Age' && <Field label="Days"><input inputMode="numeric" value={form.days} onChange={(e) => setForm({ ...form, days: e.target.value.trim() })} /></Field>}
            {form.mode === 'Date' && <Field label="Date"><input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></Field>}
          </div>
          <Field label="Only names that start with (optional)" hint="Leave empty for every file in the bucket."><input className="mono" value={form.prefix} placeholder="invoices/" spellCheck={false} onChange={(e) => setForm({ ...form, prefix: e.target.value })} /></Field>
        </Dialog>
      )}
    </Card>
  );
}

function Cors({ target: { path, jurisdiction } }: { target: Target }) {
  const client = useQueryClient();
  const key = ['r2-cors', path, jurisdiction];
  const load = async () => (await optional<{ rules?: CorsRule[] }>(`${path}/cors`, jurisdiction))?.rules ?? [];
  const query = useApi(key, load);
  const [form, setForm] = useState<{ text: string; /** The rules that the text started from. */ from: CorsRule[] } | null>(null);
  const [problem, setProblem] = useState('');
  const [tries, setTries] = useState(0);
  const edit = useAction(async () => {
    const from = await load();
    client.setQueryData(key, from);
    setProblem('');
    save.reset();
    setForm({ text: JSON.stringify(from.length ? from : CORS_STARTER, null, 2), from });
  }, { needs: NEEDS });
  // Saving replaces the whole list, so rules that were added elsewhere in the meantime are not dropped without asking.
  const save = useAction(async ({ rules, from }: { rules: CorsRule[]; from: CorsRule[] }) => {
    if (!same(await load(), from) && !(await ask({ title: 'Replace newer rules?', body: 'The CORS rules of this bucket were changed elsewhere after you opened them. Saving replaces them with yours.', action: 'Replace rules' }))) return;
    await call({ method: 'PUT', path: `${path}/cors`, jurisdiction, body: { rules } });
    setForm((now) => (now?.from === from ? null : now));
    toast.ok('CORS rules saved');
  }, { refresh: [key], needs: NEEDS, inline: true });
  const clear = useAction(() => call({ method: 'DELETE', path: `${path}/cors`, jurisdiction }), { success: 'CORS rules removed', refresh: [key], needs: NEEDS });
  const has = !!query.data?.length;
  const submit = () => {
    if (save.isPending) return;
    setProblem('');
    setTries(tries + 1);
    try {
      save.mutate({ rules: readCors(form!.text), from: form!.from });
    } catch (e) {
      setProblem((e as Error).message);
    }
  };
  return (
    <Card title="CORS rules" actions={
      <>
        {has && <Button kind="danger" busy={clear.isPending} onClick={async () => { if (await ask({ title: 'Remove the CORS rules?', body: 'Scripts on other sites can no longer read files from this bucket.', action: 'Remove rules' })) clear.mutate(); }}>Remove rules</Button>}
        <Button disabled={!query.data} busy={edit.isPending} onClick={() => edit.mutate()}>{has ? 'Edit rules' : <><Plus size={14} /> Add rules</>}</Button>
      </>
    }>
      <Async query={query} rows={2} needs={NEEDS}>
        {(rules) => !rules.length ? <p className="muted s-none">Scripts on other sites cannot read or upload files here. Add rules to allow the sites that should.</p> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Sites</th><th>Methods</th><th>Headers they may send</th><th>Browsers remember it for</th></tr></thead>
            <tbody>{rules.map((r, i) => (
              <tr key={i}>
                <td><div className="cell mono" title={r.allowed.origins.join('\n')}>{r.allowed.origins.join(', ')}</div></td>
                <td>{r.allowed.methods.join(', ')}</td>
                <td><div className="cell">{r.allowed.headers?.join(', ') || dash}</div></td>
                <td>{r.maxAgeSeconds === undefined ? dash : `${num(r.maxAgeSeconds)} s`}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Async>
      {form && (
        <Dialog wide title="CORS rules" stay={save.isPending} onClose={() => { if (!save.isPending) setForm(null); }} onSubmit={submit} footer={<><Button disabled={save.isPending} onClick={() => setForm(null)}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending}>Save rules</Button></>}>
          <Field label="Rules as JSON" hint="Each rule lists the sites (origins) and methods that are allowed. The notation of Cloudflare's dashboard and of S3 works as well."><textarea rows={16} value={form.text} readOnly={save.isPending} spellCheck={false} onChange={(e) => setForm({ ...form, text: e.target.value })} /></Field>
          <FormError error={problem || save.error} attempt={tries} />
        </Dialog>
      )}
    </Card>
  );
}

const EVENTS: Record<string, string> = { PutObject: 'upload', CopyObject: 'copy', CompleteMultipartUpload: 'large upload finished', DeleteObject: 'delete', LifecycleDeletion: 'deleted by a lifecycle rule' };
interface Notifications {
  queues?: { queueId: string; queueName?: string; rules: { ruleId?: string; actions: string[]; prefix?: string; suffix?: string; description?: string }[] }[];
}

function Events({ target: { path, jurisdiction } }: { target: Target }) {
  const query = useApi(['r2-events', path, jurisdiction], async () => (await optional<Notifications>(path.replace('/r2/buckets/', '/event_notifications/r2/') + '/configuration', jurisdiction))?.queues ?? []);
  return (
    <Card title="Event notifications" actions={!!query.data?.length && <Button onClick={() => go('queues')}>Open queues</Button>}>
      <Async query={query} rows={2} needs={NEEDS}>
        {(queues) => !queues.length ? <p className="muted s-none">Cloudflare can send a message to a queue when files change. Set it up in the dashboard or with Wrangler, and it is listed here.</p> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Queue</th><th>Sends a message on</th><th>Names that start with</th><th>Names that end with</th></tr></thead>
            <tbody>{queues.flatMap((q) => q.rules.map((r, i) => (
              <tr key={`${q.queueId}-${r.ruleId ?? i}`}>
                <td><div className="cell">{q.queueName ?? q.queueId}</div>{r.description && <div className="small faint cell">{r.description}</div>}</td>
                <td>{r.actions.map((a) => EVENTS[a] ?? a).join(', ').replace(/^./, (c) => c.toUpperCase())}</td>
                <td className="mono">{r.prefix || dash}</td>
                <td className="mono">{r.suffix || dash}</td>
              </tr>
            )))}</tbody>
          </table></div>
        )}
      </Async>
    </Card>
  );
}
