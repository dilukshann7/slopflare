import { useQueryClient } from '@tanstack/react-query';
import { Clock, Download, Pencil, Plus, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { useAccount } from '../lib/account';
import { call, CfError, enc, get, getAll, saveAs, useAction, useApi } from '../lib/api';
import { ANALYTICS, figures, FREE, today } from '../lib/data-metrics';
import { ago, bytes, dateTime, num } from '../lib/format';
import { leave, useLeaveGuard } from '../lib/leave';
import { usePins } from '../lib/pins';
import { go, useRoute } from '../lib/route';
import { asShown, changedParts, expiryQuery, JURISDICTIONS, keepLineEnds, keyExists, noteWrite, prettyJson, settled, withChanges, type ExpiryMode, type KvChange, type KvPart, type KvStored, type KvWrite } from '../lib/storage';
import type { KvKey, KvNamespace } from '../lib/types';
import { DateInput } from '../ui/date-input';
import { Figures, RangePicker, useRange } from '../ui/figures';
import { ask, Async, Button, Card, CopyButton, Dialog, Empty, Field, IconButton, Page, SearchBox, Tabs } from '../ui/kit';
import { RowPin } from '../ui/pin';
import { toast } from '../ui/toast';
import { useKvFiles } from './kv-files';
import { KvMetrics } from './kv-metrics';
import { MoveCard, useMoves } from './moves';
import { Check } from './r2';
import { Allowance, size } from './stores';
import './storage.css';

type Namespace = KvNamespace & { jurisdiction?: string };
const NEEDS = 'Workers KV Storage';

export function KV({ namespaceId }: { namespaceId?: string }) {
  const [, , tab] = useRoute();
  return !namespaceId ? <List /> : tab === 'metrics' ? <MetricsView id={namespaceId} /> : <NamespaceView id={namespaceId} />;
}

function NameDialog({ title, action, initial = '', create, busy, onClose, onSubmit }: { title: string; action: string; initial?: string; create?: boolean; busy: boolean; onClose: () => void; onSubmit: (name: string, jurisdiction: string) => void }) {
  // A name that was changed elsewhere meanwhile is not one that was typed here.
  const [start] = useState(initial);
  const [name, setName] = useState(start);
  const [where, setWhere] = useState('');
  const ready = !!name.trim() && name.trim() !== start;
  return (
    <Dialog title={title} stay={busy} onClose={() => { if (!busy) onClose(); }} onSubmit={() => ready && onSubmit(name.trim(), where)} footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={busy} disabled={!ready}>{action}</Button></>}>
      <Field label="Name"><input value={name} spellCheck={false} onChange={(e) => setName(e.target.value)} /></Field>
      {create && (
        <Field label="Where data is stored" hint={where ? `Values are guaranteed to stay in this jurisdiction: ${JURISDICTIONS[where]}. It cannot be changed later.` : 'It cannot be changed later.'}>
          <select value={where} onChange={(e) => setWhere(e.target.value)}><option value="">Anywhere</option>{['eu', 'us', 'fedramp'].map((id) => <option key={id} value={id}>{JURISDICTIONS[id]}</option>)}</select>
        </Field>
      )}
    </Dialog>
  );
}

interface Usage {
  storage: { max: { keyCount: number; byteCount: number }; dimensions: { namespaceId: string; date: string } }[];
  month: { sum: { requests: number }; dimensions: { namespaceId: string; actionType: string } }[];
  day: { sum: { requests: number }; dimensions: { actionType: string } }[];
}
/** What every namespace holds and did in 30 days, and what all of them did today. */
function useUsage() {
  const account = useAccount();
  return useApi(['kv-usage', account.id], async () => {
    const now = Date.now(), data = await figures<Usage>(account.id, `query KvUsage($account: string!, $since: Time!, $today: Time!, $day: Date!) {
      viewer { accounts(filter: { accountTag: $account }) {
        storage: kvStorageAdaptiveGroups(limit: 10000, filter: { date_geq: $day }, orderBy: [date_DESC]) { max { keyCount byteCount } dimensions { namespaceId date } }
        month: kvOperationsAdaptiveGroups(limit: 10000, filter: { datetime_geq: $since }) { sum { requests } dimensions { namespaceId actionType } }
        day: kvOperationsAdaptiveGroups(limit: 10, filter: { datetime_geq: $today }) { sum { requests } dimensions { actionType } }
      } }
    }`, { since: new Date(now - 30 * 86_400_000).toISOString(), today: `${today()}T00:00:00Z`, day: today(now - 3 * 86_400_000) });
    // The newest reading of each namespace comes first.
    const held = new Map<string, Usage['storage'][number]['max']>();
    for (const { max, dimensions } of data?.storage ?? []) if (!held.has(dimensions.namespaceId)) held.set(dimensions.namespaceId, max);
    const did = new Map((data?.month ?? []).map((g) => [`${g.dimensions.namespaceId} ${g.dimensions.actionType}`, g.sum.requests]));
    return { held, did: (id: string, what: string) => did.get(`${id} ${what}`) ?? 0, day: (what: string) => data?.day.find((g) => g.dimensions.actionType === what)?.sum.requests ?? 0, bytes: [...held.values()].reduce((n, m) => n + m.byteCount, 0) };
  });
}

function List() {
  const account = useAccount();
  const pins = usePins(account.id);
  const path = `/accounts/${account.id}/storage/kv/namespaces`;
  const key = ['kv', account.id];
  const query = useApi(key, () => getAll<Namespace>(path, {}, 100));
  const usage = useUsage(), used = usage.data;
  const [text, setText] = useState('');
  const [dialog, setDialog] = useState<'new' | Namespace | null>(null);
  const create = useAction((body: { title: string; jurisdiction?: string }) => call({ method: 'POST', path, body }), { success: 'Namespace created', refresh: [key], needs: NEEDS, onDone: () => setDialog((now) => (now === 'new' ? null : now)) });
  const rename = useAction(({ id, title }: Namespace) => call({ method: 'PUT', path: `${path}/${id}`, body: { title } }), { success: 'Namespace renamed', refresh: [key], needs: NEEDS, onDone: ({ id }) => setDialog((now) => (now && now !== 'new' && now.id === id ? null : now)) });
  const remove = useAction((n: Namespace) => call({ method: 'DELETE', path: `${path}/${n.id}` }), { success: 'Namespace deleted', refresh: [key], needs: NEEDS });
  const words = text.trim().toLowerCase();
  const shown = query.data?.filter((n) => n.title.toLowerCase().includes(words) || n.id.includes(words)) ?? [];
  const add = <Button kind="primary" onClick={() => setDialog('new')}><Plus size={15} /> Create namespace</Button>;
  return (
    <Page title="KV" actions={add}>
      {!!query.data?.length && (
        <Figures query={usage} what="the usage of KV" needs={ANALYTICS}>
          {(u) => (
            <div className="tiles">
              {([['Reads today', 'read'], ['Writes today', 'write'], ['Deletes today', 'delete'], ['Lists today', 'list']] as const).map(([label, id]) => <Allowance key={id} label={label} value={u.day(id)} free={FREE.kv[id]} per="a day" />)}
              <Allowance label="Storage" value={u.bytes} free={FREE.kv.storage} format={size} />
            </div>
          )}
        </Figures>
      )}
      <Card title={<><h2>Namespaces</h2>{!!query.data?.length && <span className="count">{num(query.data.length)}</span>}</>} actions={((query.data?.length ?? 0) > 8 || text) && <SearchBox value={text} onChange={setText} placeholder="Filter namespaces" />}>
        <Async query={query} rows={5} needs={NEEDS}>
          {(list) => !list.length ? <Empty title="No namespaces yet" action={add}>A namespace holds keys and values that Workers can read quickly anywhere.</Empty> : !shown.length ? <Empty title={`No namespace is named like “${text}”`} action={<Button onClick={() => setText('')}>Clear filter</Button>} /> : (
            <>
              <div className="table-wrap"><table>
                <thead><tr><th>Name</th><th className="num">Keys</th><th className="num">Storage</th><th className="num">Reads</th><th className="num">Writes</th><th>Stored in</th><th><span className="sr">Actions</span></th></tr></thead>
                <tbody>{shown.map((n) => (
                  <tr key={n.id}>
                    <td><div className="cell"><button className="link" onClick={() => go('kv', n.id)}>{n.title}</button><div className="st-id small faint mono"><span className="truncate">{n.id}</span><CopyButton text={n.id} label="Copy ID" /></div></div></td>
                    <td className="num">{num(used?.held.get(n.id)?.keyCount)}</td>
                    <td className="num">{bytes(used?.held.get(n.id)?.byteCount)}</td>
                    <td className="num">{num(used?.did(n.id, 'read'))}</td>
                    <td className="num">{num(used?.did(n.id, 'write'))}</td>
                    <td className="muted">{(n.jurisdiction && JURISDICTIONS[n.jurisdiction]) || 'Anywhere'}</td>
                    <td className="end">
                      <RowPin pin={{ name: n.title, to: ['kv', n.id] }} pins={pins} />
                      <IconButton label={`Rename ${n.title}`} title="Rename" onClick={() => setDialog(n)}><Pencil size={14} /></IconButton>
                      <IconButton label={`Delete namespace ${n.title}`} title="Delete namespace" danger onClick={async () => { if (await askDelete(n.title)) remove.mutate(n); }}><Trash2 size={14} /></IconButton>
                    </td>
                  </tr>
                ))}</tbody>
              </table></div>
              {used && <div className="table-foot"><span>Reads and writes of the last 30 days. A day starts at midnight in UTC. Keys and storage are measured once a day.</span></div>}
            </>
          )}
        </Async>
      </Card>
      {dialog === 'new' && <NameDialog create title="Create namespace" action="Create namespace" busy={create.isPending} onClose={() => setDialog(null)} onSubmit={(title, jurisdiction) => create.mutate({ title, ...(jurisdiction ? { jurisdiction } : {}) })} />}
      {dialog && dialog !== 'new' && <NameDialog title={`Rename ${dialog.title}`} action="Rename" initial={dialog.title} busy={rename.isPending} onClose={() => setDialog(null)} onSubmit={(title) => rename.mutate({ ...dialog, title })} />}
    </Page>
  );
}

const askDelete = (title: string) => ask({ title: `Delete ${title}?`, body: 'Every key and value in this namespace is deleted, and Workers that use it stop working. This cannot be undone.', action: 'Delete namespace', typeToConfirm: title });

const PAGE = 500;

/** Keys written or deleted here since the app was opened, by the address of their namespace. */
const recent = new Map<string, ReadonlyMap<string, KvChange>>();

const TABS: ['keys' | 'metrics', string][] = [['keys', 'Keys'], ['metrics', 'Metrics']];
const Views = ({ id, value }: { id: string; value: 'keys' | 'metrics' }) => <Tabs value={value} onChange={(tab) => go('kv', id, tab)} tabs={TABS} />;
const About = ({ id }: { id: string }) => <span className="row" style={{ gap: 2 }}><span className="mono">{id}</span> <CopyButton text={id} label="Copy ID" /></span>;
const back = { label: 'KV', onClick: () => go('kv') };

/** A page of its own, so that a key with unsaved changes asks before it is left. */
function MetricsView({ id }: { id: string }) {
  const account = useAccount(), info = useApi(['kv-namespace', id], () => get<Namespace>(`/accounts/${account.id}/storage/kv/namespaces/${id}`));
  const [range, setRange] = useRange('kv');
  return (
    <Page title={info.data?.title ?? '\u00a0'} back={back} part="Metrics" sub={info.data && <About id={id} />} actions={<RangePicker value={range} onChange={setRange} />}>
      <Views id={id} value="metrics" />
      <KvMetrics id={id} range={range} />
    </Page>
  );
}

function NamespaceView({ id }: { id: string }) {
  const account = useAccount();
  const path = `/accounts/${account.id}/storage/kv/namespaces/${id}`;
  const infoKey = ['kv-namespace', id];
  const info = useApi(infoKey, () => get<Namespace>(path));
  const [prefix, setPrefix] = useState('');
  const [pages, setPages] = useState(1);
  const [selected, setSelected] = useState<KvKey | 'new' | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [renaming, setRenaming] = useState(false);
  const [changes, setChanges] = useState<ReadonlyMap<string, KvChange>>(() => recent.get(path) ?? new Map());
  const unsaved = useRef(false);
  const files = useKvFiles({ id, path, name: info.data?.title, prefix, onImported: () => { recent.delete(path); setChanges(new Map()); } });
  const query = useApi(['kv-keys', id, prefix, pages], async () => {
    const keys: KvKey[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < pages; i++) {
      const res = await call<KvKey[]>({ path: `${path}/keys`, query: { limit: PAGE, prefix, cursor } });
      keys.push(...(res.result ?? []));
      cursor = res.resultInfo?.cursor || undefined;
      if (!cursor) break;
    }
    return { keys, more: !!cursor };
  }, { keep: true });
  const keys = withChanges(query.data?.keys ?? [], changes, prefix, query.dataUpdatedAt);
  const note = (entries: [string, KvKey | null][]) => {
    recent.set(path, new Map([...(recent.get(path) ?? []), ...entries.map(([name, key]): [string, KvChange] => [name, { at: Date.now(), key }])]));
    setChanges(recent.get(path)!);
  };

  const rename = useAction((title: string) => call({ method: 'PUT', path, body: { title } }), { success: 'Namespace renamed', refresh: [['kv', account.id], infoKey], needs: NEEDS, onDone: () => setRenaming(false) });
  const remove = useAction(() => call({ method: 'DELETE', path }), { success: 'Namespace deleted', refresh: [['kv', account.id]], needs: NEEDS, onDone: () => { unsaved.current = false; leave(['kv', id], 'kv'); } });
  const current = selected && selected !== 'new' ? selected.name : null;
  const discard = { title: 'Discard your changes?', body: current ? <>Your changes to <span className="mono break">{current}</span> are not saved.</> : 'The new key is not saved.', action: 'Discard changes' };
  useLeaveGuard(() => unsaved.current, discard);
  const open = async (key: KvKey | 'new') => {
    const same = key === 'new' ? selected === 'new' : key.name === current;
    if (same || !unsaved.current || (await ask(discard))) setSelected(key);
  };
  /** Asks Cloudflare, because the list on the left has only a part of the keys. */
  const taken = async (name: string) => keyExists(name, (await call<KvKey[]>({ path: `${path}/keys`, query: { prefix: name, limit: 10 } })).result ?? [], recent.get(path));
  const chosen = keys.filter((k) => picked.has(k.name)).map((k) => k.name);
  const removeMany = useAction(async (names: string[]) => {
    const failed: string[] = [];
    for (let i = 0; i < names.length; i += 10_000) {
      const batch = names.slice(i, i + 10_000);
      const { result } = await call<{ unsuccessful_keys?: string[] } | null>({ method: 'POST', path: `${path}/bulk/delete`, body: batch });
      const left = new Set(result?.unsuccessful_keys);
      failed.push(...left);
      note(batch.filter((n) => !left.has(n)).map((n) => [n, null]));
    }
    setPicked(new Set(failed));
    if (current && names.includes(current) && !failed.includes(current)) setSelected(null);
    if (failed.length) throw new Error(`${num(failed.length)} of ${num(names.length)} keys could not be deleted. They are still selected, so you can try again.`);
  }, { success: (names) => (names.length === 1 ? 'Key deleted' : `${num(names.length)} keys deleted`), needs: NEEDS });
  const noUndo = (names: string[]) => <p style={{ marginTop: 8 }}>{current && names.includes(current) && unsaved.current && <>Your changes to <span className="mono break">{current}</span> are not saved and are lost as well. </>}This cannot be undone.</p>;
  const toggle = (name: string) => setPicked((old) => { const next = new Set(old); if (!next.delete(name)) next.add(name); return next; });

  return (
    <Page
      title={info.data?.title ?? '\u00a0'}
      back={back}
      sub={info.data && <About id={id} />}
      actions={
        <>
          <Button disabled={!info.data} busy={remove.isPending} onClick={async () => { if (await askDelete(info.data!.title)) remove.mutate(); }}><Trash2 size={14} /> Delete namespace</Button>
          <Button disabled={!info.data} onClick={() => setRenaming(true)}><Pencil size={14} /> Rename</Button>
          {files.buttons}
          <Button kind="primary" onClick={() => open('new')}><Plus size={15} /> Add key</Button>
        </>
      }
    >
      <Views id={id} value="keys" />
      <MoveCard list={useMoves(id)} needs={NEEDS} />
      {files.windows}
      <div className="s-panes">
        <Card title={<SearchBox value={prefix} onChange={(v) => { setPrefix(v); setPages(1); setPicked(new Set()); }} placeholder="Keys that start with" />}>
          <Async query={query} needs={NEEDS}>
            {({ more }) => !keys.length ? <Empty title={prefix ? 'No key starts with this' : 'No keys yet'} /> : (
              <>
                <div className="s-bar">
                  <Check label="Select all keys" checked={chosen.length === keys.length} some={chosen.length > 0} onChange={() => setPicked(chosen.length === keys.length ? new Set() : new Set(keys.map((k) => k.name)))} />
                  <span className="grow muted small">{chosen.length ? `${num(chosen.length)} selected` : `${num(keys.length)}${more ? '+' : ''} ${keys.length === 1 ? 'key' : 'keys'}`}</span>
                  {chosen.length > 0 && <Button kind="danger" busy={removeMany.isPending} onClick={async () => {
                    if (await ask({ title: chosen.length === 1 ? 'Delete this key?' : `Delete ${num(chosen.length)} keys?`, body: <><div className="mono break">{chosen.slice(0, 6).map((n) => <div key={n}>{n}</div>)}</div>{chosen.length > 6 && <div>and {num(chosen.length - 6)} more</div>}{noUndo(chosen)}</>, action: chosen.length === 1 ? 'Delete key' : 'Delete keys', typeToConfirm: chosen.length > 100 ? 'delete' : undefined })) removeMany.mutate(chosen);
                  }}>Delete</Button>}
                </div>
                <div className="s-keys">
                  {keys.map((k) => (
                    <div key={k.name} className="s-key" aria-current={k.name === current}>
                      <Check label={`Select ${k.name}`} checked={picked.has(k.name)} onChange={() => toggle(k.name)} />
                      <button aria-current={k.name === current} title={k.name} onClick={() => open(k)}><span className="truncate">{k.name}</span></button>
                      {k.expiration && <span className="faint" title={`Expires ${dateTime(k.expiration * 1000)}`}><Clock size={13} aria-label={`Expires ${ago(k.expiration * 1000)}`} /></span>}
                    </div>
                  ))}
                  {more && <Button onClick={() => setPages(pages + 1)}>Show more</Button>}
                </div>
              </>
            )}
          </Async>
        </Card>
        <Card>
          {selected ? (
            <Editor
              key={selected === 'new' ? '+' : `=${selected.name}`} path={path} entry={selected === 'new' ? null : selected} unsaved={unsaved} taken={taken}
              onSaved={(k, open) => { note([[k.name, k]]); if (open) setSelected(k); }}
              onDelete={async () => { if (await ask({ title: 'Delete this key?', body: <><span className="mono break">{current}</span>{noUndo([current!])}</>, action: 'Delete key' })) removeMany.mutate([current!]); }}
            />
          ) : <Empty title="Select a key">Its value opens here, where you can edit it.</Empty>}
        </Card>
      </div>
      {renaming && <NameDialog title={`Rename ${info.data!.title}`} action="Rename" initial={info.data!.title} busy={rename.isPending} onClose={() => setRenaming(false)} onSubmit={(title) => rename.mutate(title)} />}
    </Page>
  );
}

/** Values saved here in the last minute, by the address of their key. */
const writes = new Map<string, KvWrite>();

async function readKey(path: string, key: KvKey): Promise<KvStored> {
  // Metadata and expiry come from the key itself, since the list on the left may be older.
  const [value, list] = await Promise.all([
    call({ path: `${path}/values/${enc(key.name)}`, raw: true }),
    call<KvKey[]>({ path: `${path}/keys`, query: { prefix: key.name, limit: 10 } }),
  ]);
  const { expiration, metadata } = list.result?.find((k) => k.name === key.name) ?? key;
  return settled({ text: value.text, binary: value.binary, expiration, metadata }, writes.get(`${path}/${key.name}`));
}

const PARTS: Record<KvPart, string> = { text: 'value', metadata: 'metadata', expiration: 'expiry' };
const UNITS: [string, string][] = [['60', 'minutes'], ['3600', 'hours'], ['86400', 'days']];
const NO_INPUT = { amount: '', unit: '3600', date: '' };
const metaText = (value: unknown) => (value === undefined || value === null ? '' : JSON.stringify(value, null, 2));

function Editor({ path, entry, unsaved, taken, onSaved, onDelete }: { path: string; entry: KvKey | null; unsaved: RefObject<boolean>; taken: (name: string) => Promise<boolean>; onSaved: (key: KvKey, open: boolean) => void; onDelete: () => void }) {
  const client = useQueryClient();
  const valueKey = (name: string) => ['kv-value', path, name];
  const [name, setName] = useState(entry?.name ?? '');
  const [draft, setDraft] = useState<string | null>(null);
  const [meta, setMeta] = useState<string | null>(null);
  const [mode, setMode] = useState<ExpiryMode>(entry ? 'keep' : 'never');
  const [input, setInput] = useState(NO_INPUT);
  const query = useApi(valueKey(entry?.name ?? ''), () => readKey(path, entry!), { enabled: !!entry });

  const stored: KvStored = query.data ?? {};
  const value = draft ?? stored.text ?? '';
  const metaNow = meta ?? metaText(stored.metadata);
  // Spaces at the ends are a slip in a new name, but part of the name of a key that exists.
  const target = entry ? entry.name : name.trim();
  // Each part as it was when the user began to change it. The page may load newer data in the background.
  const start = useRef<KvStored>({});
  if (draft === null) start.current.text = stored.text;
  if (meta === null) start.current.metadata = stored.metadata;
  if (mode === 'keep') start.current.expiration = stored.expiration;
  const expiry = expiryQuery(mode, input, stored.expiration);
  let metaProblem = '';
  try {
    if (metaNow.trim() && new TextEncoder().encode(JSON.stringify(JSON.parse(metaNow))).length > 1024) metaProblem = 'Metadata may be at most 1,024 bytes long.';
  } catch {
    metaProblem = 'This is not valid JSON.';
  }
  const expiryProblem = typeof expiry === 'string' ? expiry : '';
  const changed = !entry || draft !== null || meta !== null || mode !== 'keep';
  unsaved.current = entry ? changed : !!(name.trim() || draft || meta || mode !== 'never');
  const here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; unsaved.current = false; }; }, []);

  const save = useAction(async () => {
    const read = async () => {
      const now = await readKey(path, entry!).catch((e) => { throw e instanceof CfError && e.status === 404 ? new Error('This key was deleted or has expired, so nothing was saved. Copy your text if you still need it.') : e; });
      if (now.binary) throw new Error('This key now holds data that cannot be edited here. Nothing was saved.');
      return now;
    };
    // Nothing is asked or saved any more once the user has discarded the changes.
    const agreed = async (question: Parameters<typeof ask>[0]) => here.current && (await ask(question));
    // Writing replaces all of a key, so what the user did not change is read again right before.
    let kept: KvStored = {}, was: KvStored = {};
    if (entry) {
      kept = await read();
      const touched: KvPart[] = [...(draft === null ? [] : ['text' as const]), ...(meta === null ? [] : ['metadata' as const]), ...(mode === 'keep' ? [] : ['expiration' as const])];
      const newer = changedParts(touched, start.current, kept).map((p) => PARTS[p]);
      if (newer.length) {
        if (!(await agreed({ title: 'Replace newer data?', body: <>The {newer.join(' and the ')} of <span className="mono break">{target}</span> changed on Cloudflare after you opened it. Saving replaces that with yours.</>, action: 'Replace' }))) return;
        kept = await read();
      }
      was = kept;
    } else if (await taken(target)) {
      if (!(await agreed({ title: 'Replace this key?', body: <><span className="mono break">{target}</span> already exists. Its value, metadata and expiry are replaced.</>, action: 'Replace' }))) return;
      // Only needed to recognise outdated answers after this.
      was = await readKey(path, { name: target }).catch(() => ({}));
    }
    const times = expiryQuery(mode, input, kept.expiration);
    if (typeof times === 'string') throw new Error(times);
    const metadata: unknown = meta === null ? (kept.metadata ?? undefined) : meta.trim() ? JSON.parse(meta) : undefined;
    const text = draft === null ? (kept.text ?? '') : keepLineEnds(draft, kept.text ?? '');
    if (!here.current) return;
    // Writing a value erases its metadata and expiry unless both are sent again. This address takes
    // JSON; the one for a single value takes a form, which would turn every LF in the text into CRLF.
    const { result } = await call<{ unsuccessful_keys?: string[] } | null>({ method: 'PUT', path: `${path}/bulk`, body: [{ key: target, value: text, ...times, ...(metadata === undefined ? {} : { metadata }) }] });
    if (result?.unsuccessful_keys?.length) throw new Error('Cloudflare could not save this value. Try again.');
    const expiration = times.expiration_ttl ? Math.floor(Date.now() / 1000) + times.expiration_ttl : times.expiration;
    const now = { text, expiration, metadata };
    noteWrite(writes, `${path}/${target}`, was, now);
    client.setQueryData<KvStored>(valueKey(target), now);
    setDraft(null);
    setMeta(null);
    setMode('keep');
    setInput(NO_INPUT);
    onSaved({ name: target, expiration, metadata }, here.current);
    toast.ok('Value saved');
  }, { needs: NEEDS });
  // Text that is typed while a value is being saved would be lost, so the fields wait.
  const busy = save.isPending;
  const ready = !!target && !metaProblem && !expiryProblem && changed && !busy;
  const pretty = prettyJson(value);
  const size = new TextEncoder().encode(value).length;
  const mixed = draft !== null && !!stored.text && keepLineEnds(asShown(stored.text), stored.text) !== stored.text;

  const body = (
    <form className="stack s-editor" onSubmit={(e) => { e.preventDefault(); if (ready) save.mutate(); }}>
      {entry ? (
        <div className="row between">
          <h2 className="mono break">{entry.name}</h2>
          <span className="row" style={{ gap: 2 }}>
            <CopyButton text={entry.name} label="Copy key" />
            <IconButton label="Download value" onClick={() => saveAs({ path: `${path}/values/${enc(entry.name)}` }, entry.name, `${NEEDS} Read`)}><Download size={14} /></IconButton>
            <IconButton label="Delete key" danger disabled={busy} onClick={onDelete}><Trash2 size={14} /></IconButton>
          </span>
        </div>
      ) : <Field label="Key"><input autoFocus className="mono" value={name} readOnly={busy} spellCheck={false} onChange={(e) => setName(e.target.value)} /></Field>}
      {stored.binary && draft === null ? <Empty title="This value cannot be edited here">{stored.binary.bytes === undefined ? 'It is' : `It is ${bytes(stored.binary.bytes)} of`} binary or very large data. You can download it.</Empty> : (
        <>
          <Field label="Value" hint={`${bytes(size)}${mixed ? '. This value mixes two kinds of line breaks. Saving makes them all the same.' : ''}`}><textarea className="s-value" value={value} readOnly={busy} spellCheck={false} onChange={(e) => setDraft(e.target.value === asShown(stored.text ?? '') ? null : e.target.value)} /></Field>
          <div className="s-two">
            <div className="stack tight">
              <Field label="Expires" hint={mode === 'keep' && stored.expiration ? `On ${dateTime(stored.expiration * 1000)}` : undefined}>
                <select value={mode} disabled={busy} onChange={(e) => setMode(e.target.value as ExpiryMode)}>
                  {entry && <option value="keep">{stored.expiration ? `Keep: ${ago(stored.expiration * 1000)}` : 'Never'}</option>}
                  {(!entry || stored.expiration) && <option value="never">Never</option>}
                  <option value="after">After a time</option>
                  <option value="at">On a date</option>
                </select>
              </Field>
              {mode === 'after' && <div className="row"><input inputMode="decimal" aria-label="Time until it expires" value={input.amount} readOnly={busy} onChange={(e) => setInput({ ...input, amount: e.target.value.trim() })} /><select aria-label="Unit" value={input.unit} disabled={busy} onChange={(e) => setInput({ ...input, unit: e.target.value })}>{UNITS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select></div>}
              {mode === 'at' && <DateInput type="datetime-local" aria-label="Expiry date" value={input.date} readOnly={busy} onChange={(e) => setInput({ ...input, date: e.target.value })} />}
              {expiryProblem && <span className="small muted">{expiryProblem}</span>}
            </div>
            <Field label="Metadata as JSON (optional)" hint={metaProblem ? <span className="s-bad">{metaProblem}</span> : undefined}><textarea rows={3} value={metaNow} readOnly={busy} placeholder={'{"owner":"web"}'} spellCheck={false} onChange={(e) => setMeta(e.target.value === metaText(stored.metadata) ? null : e.target.value)} /></Field>
          </div>
          <div className="row">
            <Button type="submit" kind="primary" busy={busy} disabled={!ready}>Save value</Button>
            {pretty !== null && <Button disabled={busy} onClick={() => setDraft(pretty)}>Format JSON</Button>}
          </div>
        </>
      )}
    </form>
  );
  return entry ? <Async query={query} needs={NEEDS}>{() => body}</Async> : body;
}
