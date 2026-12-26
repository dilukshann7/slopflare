import { Download, FilePlus2, LoaderCircle, Pencil, Plus, Trash2 } from 'lucide-react';
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { SECTIONS } from '../data/resources';
import { useAccount } from '../lib/account';
import { bridge, call, CfError, enc, explain, get, useAction, useApi } from '../lib/api';
import { useHere } from '../lib/careful';
import { ago, dateTime, num } from '../lib/format';
import { bodyOf, entryProblem, exact, exampleOf, keyOf, KINDS, kindOf, losesQuery, manyQuestion, merge, notInFile, optionsOf, readMany, valueOf, writeMany, type Entry, type Kind, type Redirect } from '../lib/list-entries';
import { go } from '../lib/route';
import { ascii, same } from '../lib/tunnel';
import { FileInput } from '../ui/file-input';
import { ask, Async, Button, Card, CopyButton, Empty, Field, FormError, IconButton, Page, SearchBox, Segmented } from '../ui/kit';
import { useResource } from '../ui/resource';
import { toast } from '../ui/toast';
import { confirmWord, EditDialog, Toggle } from './media-parts';
import type { ItemProps } from './registry';
import { RedirectSwitches } from './redirects';
import './security.css';
import './workers.css';

const LISTS = SECTIONS.firewall.find((r) => r.id === 'lists')!, NEEDS = LISTS.needs!;
/** So many are loaded for the page. Cloudflare looks for the others when somebody searches. */
const MOST = 5000, PAGE = 200;

interface Loaded { entries: Entry[]; more: boolean }
async function load(path: string, search?: string, most = MOST): Promise<Loaded> {
  const entries: Entry[] = [];
  let cursor: string | undefined;
  do {
    const res = await call<Entry[] | null>({ path, query: { per_page: 500, cursor, search } });
    entries.push(...(res.result ?? []));
    cursor = res.resultInfo?.cursors?.after || res.resultInfo?.cursor || undefined;
  } while (cursor && entries.length < most);
  return { entries, more: !!cursor };
}
/** Every entry as it is now, for what must not miss one. */
const loadAll = async (path: string) => (await load(path, undefined, Infinity)).entries;

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** Cloudflare changes a list in the background, one change of the account at a time. This waits until it says how it went. */
async function finished(account: string, answer: { operation_id?: string } | undefined): Promise<void> {
  if (!answer?.operation_id) return;
  for (const end = Date.now() + 120_000, waits = [300, 700, 1000, 2000]; Date.now() < end;) {
    const op = await get<{ status?: string; error?: string }>(`/accounts/${account}/rules/lists/bulk_operations/${enc(answer.operation_id)}`);
    if (op.status === 'completed') return;
    if (op.status === 'failed') throw new Error(`Cloudflare could not make the change. ${op.error ?? ''}`.trim());
    await pause(waits.length > 1 ? waits.shift()! : waits[0]);
  }
  throw new Error('Cloudflare is still working on it. Look at the list again in some minutes.');
}

type Open = { kind: 'one'; entry?: Entry } | { kind: 'many' } | null;

export function ListPage({ id }: ItemProps) {
  const account = useAccount(), { query: lists, key: listsKey } = useResource(LISTS), list = lists.data?.rows.find((l) => l.id === id), kind = kindOf(list?.kind), words = KINDS[kind];
  const path = `/accounts/${account.id}/rules/lists/${enc(id)}/items`, cache = ['list-entries', account.id, id], [text, setText] = useState(''), [open, setOpen] = useState<Open>(null), [chosen, setChosen] = useState<string[]>([]), [limit, setLimit] = useState(PAGE);
  const all = useApi([...cache, ''], () => load(path)), search = useDeferredValue(text.trim());
  // As long as everything is here, nobody has to be asked.
  const far = !!all.data?.more && !!search, found = useApi([...cache, 'search', search], () => load(path, search), { enabled: far, keep: true }), query = far ? found : all;
  const shown = useMemo(() => { const w = search.toLowerCase(), rows = query.data?.entries ?? []; return far || !w ? rows : rows.filter((e) => `${valueOf(kind, e)} ${e.redirect?.target_url ?? ''} ${e.comment ?? ''}`.toLowerCase().includes(w)); }, [query.data, search, far, kind]);
  useEffect(() => { setChosen([]); setLimit(PAGE); }, [search]);
  const refresh = [cache, listsKey], picked = shown.filter((e) => chosen.includes(e.id!));
  const remove = useAction(async (entries: Entry[]) => { await finished(account.id, (await call<{ operation_id: string }>({ method: 'DELETE', path, body: { items: entries.map((e) => ({ id: e.id })) } })).result); }, { success: (e) => (e.length === 1 ? 'Entry deleted' : `${num(e.length)} entries deleted`), refresh, needs: NEEDS, onDone: () => setChosen([]) });
  const erase = async (entries: Entry[]) => {
    const one = entries.length === 1, body = kind === 'redirect' ? `Visitors get the old ${one ? 'address' : 'addresses'} again, if the list is turned on.` : list!.num_referencing_filters ? `${num(list!.num_referencing_filters)} ${list!.num_referencing_filters === 1 ? 'rule uses' : 'rules use'} this list, and no longer match ${one ? 'it' : 'them'}.` : 'No rule uses this list now.';
    if (await ask({ title: one ? `Delete ${valueOf(kind, entries[0])}?` : `Delete ${exact(entries.length)} entries?`, body, action: one ? 'Delete entry' : 'Delete entries', typeToConfirm: entries.length > 20 ? 'delete' : undefined })) remove.mutate(entries);
  };
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    try {
      const entries = await loadAll(path), missing = notInFile(kind, entries);
      if (missing && !(await ask({ title: `Export ${list!.name}?`, body: missing, action: 'Export CSV', safe: true }))) return;
      const res = await bridge.saveText(writeMany(kind, entries), `${list!.name}.csv`);
      if (res?.ok) toast.ok(`${exact(entries.length)} ${entries.length === 1 ? 'entry' : 'entries'} saved to ${res.path}`);
      else if (res) toast.error(res.error ?? 'Could not save the file');
    } catch (e) {
      toast.error(`Nothing was saved, because the list could not be read. ${explain(e, NEEDS)}`);
    } finally {
      setSaving(false);
    }
  };
  const add = <><Button onClick={() => setOpen({ kind: 'many' })}><FilePlus2 size={14} /> Add many</Button><Button kind="primary" onClick={() => setOpen({ kind: 'one' })}><Plus size={15} /> Add {words.one}</Button></>;
  return (
    <Page
      title={list?.name} back={{ label: 'Lists', onClick: () => go('firewall', 'lists') }}
      sub={list && <>{words.title}{list.description ? `. ${list.description}` : ''}</>}
      actions={list && add}
    >
      <Async query={lists} bare needs={NEEDS}>
        {() => !list ? <Card><Empty title="This list no longer exists" action={<Button onClick={() => go('firewall', 'lists')}>Show all lists</Button>}>It may have been deleted since the page was loaded.</Empty></Card> : (
          <div className="stack">
            {kind === 'redirect' ? <RedirectSwitches lists={[list]} /> : !list.num_referencing_filters && <div className="note-box"><div>No rule uses this list yet. Write <span className="mono">{{ ip: 'ip.src', hostname: 'http.host', asn: 'ip.src.asnum', redirect: '' }[kind]} in ${list.name}</span> into the condition of a rule. <CopyButton text={`${{ ip: 'ip.src', hostname: 'http.host', asn: 'ip.src.asnum', redirect: '' }[kind]} in $${list.name}`} label="Copy the condition" /></div></div>}
            <Card
              title={<><h2>Entries</h2>{!!all.data && <span className="count">{num(search ? shown.length : Math.max(list.num_items ?? 0, all.data.entries.length))}{far && found.data?.more ? '+' : ''}</span>}</>}
              actions={(
                <>
                  {(all.data?.entries.length ?? 0) > 5 || text ? <SearchBox value={text} onChange={setText} placeholder="Search entries" /> : null}
                  {!!all.data?.entries.length && <Button busy={saving} onClick={save}>{!saving && <Download size={14} />} Export CSV</Button>}
                </>
              )}
            >
              {remove.isPending && <div className="note-box wk-in-card" role="status"><LoaderCircle size={15} className="spin" /><div>Cloudflare is deleting {remove.variables?.length === 1 ? 'the entry' : `${num(remove.variables?.length)} entries`}. This can take a moment.</div></div>}
              <Async query={query} needs={NEEDS}>
                {({ more }) => !shown.length ? (search ? <Empty title={`Nothing matches “${text}”`} action={<Button onClick={() => setText('')}>Clear search</Button>}>{far && kind === 'ip' && 'Cloudflare finds only addresses that begin with your text.'}</Empty> : <Empty title={`No ${words.many} yet`}>{kind === 'redirect' ? 'Add an old address and where it leads now, or many of them at once from a file.' : `Add ${words.many} one by one, or many at once from a file.`}</Empty>) : (
                  <>
                    <div className="table-wrap">
                      <table>
                        <thead>
                          <tr>
                            <th className="in-pick"><input type="checkbox" aria-label="Choose all" checked={picked.length === shown.length} onChange={(e) => setChosen(e.target.checked ? shown.map((x) => x.id!) : [])} /></th>
                            {kind === 'redirect' ? <><th>From</th><th>To</th><th>Code</th></> : <th>{{ ip: 'IP address', hostname: 'Hostname', asn: 'Network' }[kind]}</th>}
                            <th>Comment</th><th>Added</th><th><span className="sr">Actions</span></th>
                          </tr>
                        </thead>
                        <tbody>{shown.slice(0, limit).map((e) => {
                          const name = valueOf(kind, e), options = e.redirect && optionsOf(e.redirect);
                          return (
                            <tr key={e.id}>
                              <td className="in-pick"><input type="checkbox" aria-label={`Choose ${name}`} checked={chosen.includes(e.id!)} onChange={(x) => setChosen(x.target.checked ? [...chosen, e.id!] : chosen.filter((c) => c !== e.id))} /></td>
                              <td><button type="button" className="link mono cell" title={name} onClick={() => setOpen({ kind: 'one', entry: e })}>{kind === 'asn' ? `AS${name}` : name}</button>{!!options?.length && <div className="small faint">{options.join(', ')}</div>}{e.hostname?.exclude_exact_hostname === false && <div className="small faint">and the domain itself</div>}</td>
                              {e.redirect && <><td><div className="mono cell" title={e.redirect.target_url}>{e.redirect.target_url}</div></td><td>{e.redirect.status_code ?? 301}</td></>}
                              <td className="muted"><div className={kind === 'redirect' ? 'cell ls-short' : 'cell'} title={e.comment}>{e.comment || '\u2013'}</div></td>
                              <td className="muted ls-when" title={dateTime(e.created_on)}>{ago(e.created_on)}</td>
                              <td className="end"><IconButton label={`Edit ${name}`} onClick={() => setOpen({ kind: 'one', entry: e })}><Pencil size={15} /></IconButton><IconButton label={`Delete ${name}`} danger disabled={remove.isPending} onClick={() => erase([e])}><Trash2 size={15} /></IconButton></td>
                            </tr>
                          );
                        })}</tbody>
                      </table>
                    </div>
                    {(picked.length > 0 || shown.length > limit || more) && (
                      <div className="table-foot">
                        <span>{picked.length ? `${num(picked.length)} chosen` : [shown.length > limit && `Showing ${num(limit)} of ${num(shown.length)}.`, more && `Only the first ${num(shown.length)}${search ? ' that match' : ''} were loaded. ${search ? 'Write more of it' : 'Search'} to find the others.`].filter(Boolean).join(' ')}</span>
                        <span className="row">{shown.length > limit && <Button onClick={() => setLimit(limit + PAGE)}>Show more</Button>}{picked.length > 0 && <Button kind="danger" busy={remove.isPending} onClick={() => erase(picked)}>{!remove.isPending && <Trash2 size={14} />} Delete chosen</Button>}</span>
                      </div>
                    )}
                  </>
                )}
              </Async>
            </Card>
            {open?.kind === 'one' && <EntryDialog kind={kind} path={path} old={open.entry} known={all.data?.entries ?? []} complete={!!all.data && !all.data.more} refresh={refresh} onClose={() => setOpen(null)} />}
            {open?.kind === 'many' && <ManyDialog kind={kind} path={path} name={list.name} now={all.data} refresh={refresh} used={!!list.num_referencing_filters || kind === 'redirect'} onClose={() => setOpen(null)} />}
          </div>
        )}
      </Async>
    </Page>
  );
}

const CODES: [string, string][] = [['301', '301, for good'], ['302', '302, for now'], ['308', '308, for good, and forms are sent again'], ['307', '307, for now, and forms are sent again']];

/** One entry. Cloudflare has no way to change one: the same address with other values replaces it, and another address is a new entry. */
function EntryDialog({ kind, path, old, known, complete, refresh, onClose }: { kind: Kind; path: string; old?: Entry; known: Entry[]; /** Whether `known` are all entries. */ complete: boolean; refresh: unknown[][]; onClose: () => void }) {
  const account = useAccount(), words = KINDS[kind], [value, setValue] = useState(old ? valueOf(kind, old) : ''), [comment, setComment] = useState(old?.comment ?? ''), [apex, setApex] = useState(old?.hostname?.exclude_exact_hostname === false);
  const [r, setR] = useState<Redirect>({ source_url: '', target_url: '', status_code: 301, ...old?.redirect }), set = (next: Partial<Redirect>) => setR((now) => ({ ...now, ...next }));
  const wild = value.trim().startsWith('*.');
  const made = (): Entry => bodyOf(kind, {
    comment,
    ...(kind === 'ip' ? { ip: value.trim() } : kind === 'asn' ? { asn: Number(value.trim().replace(/^AS/i, '') || NaN) } : kind === 'hostname' ? { hostname: { ...old?.hostname, url_hostname: ascii(value.trim()), ...(wild && (apex || old?.hostname?.exclude_exact_hostname !== undefined) ? { exclude_exact_hostname: !apex } : {}) } } : { redirect: { ...r, source_url: r.source_url.trim(), target_url: r.target_url.trim(), ...(r.subpath_matching || old ? {} : { preserve_path_suffix: undefined }) } }),
  });
  const example = kind === 'redirect' ? exampleOf({ ...r, source_url: r.source_url.trim(), target_url: r.target_url.trim() }) : null;
  return (
    <EditDialog<Entry>
      title={old ? `Edit ${valueOf(kind, old)}` : `Add ${words.one}`} wide={kind === 'redirect'} action={old ? 'Save' : `Add ${words.one}`} success={old ? 'Entry saved' : 'Entry added'} needs={NEEDS} refresh={refresh} onClose={onClose}
      problem={() => entryProblem(kind, made())}
      body={() => { const next = made(); return old && same(next, bodyOf(kind, old)) ? null : next; }}
      sure={async (next) => {
        const twin = known.find((e) => keyOf(kind, e) === keyOf(kind, next) && e.id !== old?.id);
        return !twin || ask({ title: 'This is already in the list', body: `${valueOf(kind, twin)}${twin.redirect ? ` leads to ${twin.redirect.target_url} now` : twin.comment ? ` has the comment “${twin.comment}”` : ' has no comment'}. What you entered takes its place.`, action: 'Replace it' });
      }}
      save={async (next) => {
        if (old) {
          const now = await get<Entry>(`${path}/${enc(old.id!)}`).catch((e) => { if (e instanceof CfError && e.status === 404) return null; throw e; });
          if (!now || !same(bodyOf(kind, now), bodyOf(kind, old))) throw new Error('This entry was changed or deleted elsewhere after you opened it, so nothing was saved. Close this window and look at the list again.');
        }
        const send = (method: 'POST' | 'DELETE', body: unknown) => call<{ operation_id: string }>({ method, path, body }).then((res) => finished(account.id, res.result));
        await send('POST', [next]);
        // First the new one, so that there is never a moment without any.
        if (old && keyOf(kind, old) !== keyOf(kind, next)) await send('DELETE', { items: [{ id: old.id }] }).catch((e: Error) => { throw new Error(`The new entry was added, but the old one is still in the list. ${e.message}`); });
      }}
    >
      {kind === 'redirect' ? (
        <>
          <Field label="From" hint="Without https://, it counts for http:// too."><input className="mono" value={r.source_url} placeholder="example.com/old" spellCheck={false} onChange={(e) => set({ source_url: e.target.value })} /></Field>
          <Field label="To"><input className="mono" value={r.target_url} placeholder="https://example.com/new" spellCheck={false} onChange={(e) => set({ target_url: e.target.value })} /></Field>
          {example && <div className="ls-example" role="status"><span className="small muted">For example</span><span className="mono">{example.from}</span><span className="small muted">leads to</span><span className="mono">{example.to}</span></div>}
          {losesQuery(r) && <p className="small muted">The query string of the visitor replaces the one in the new address. To keep that one, turn off “Keep the query string”.</p>}
          <Field label="Status code"><select value={String(r.status_code ?? 301)} onChange={(e) => set({ status_code: Number(e.target.value) })}>{CODES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field>
          <Toggle label="Keep the query string" text="What stands after the ? in the address of the visitor, such as ?utm_source=mail. Otherwise it is lost." checked={!!r.preserve_query_string} onChange={(on) => set({ preserve_query_string: on })} />
          <Toggle label="Include subdomains" text="Also redirect the same path on every name below this hostname." checked={!!r.include_subdomains} onChange={(on) => set({ include_subdomains: on })} />
          <Toggle label="Include everything below this path" text="Also redirect longer addresses that begin with this one." checked={!!r.subpath_matching} onChange={(on) => set({ subpath_matching: on })} />
          {r.subpath_matching && <Toggle label="Keep what stands below" text="Otherwise all of them lead to the same address." checked={r.preserve_path_suffix !== false} onChange={(on) => set({ preserve_path_suffix: on })} />}
        </>
      ) : <Field label={{ ip: 'IP address or range', hostname: 'Hostname', asn: 'Number of the network' }[kind]} hint={kind === 'hostname' ? 'A * stands for every name in front, as in *.example.com.' : undefined}><input className="mono" value={value} placeholder={{ ip: '203.0.113.0/24', hostname: 'shop.example.com', asn: '64500' }[kind]} spellCheck={false} onChange={(e) => setValue(e.target.value)} /></Field>}
      {kind === 'hostname' && wild && <Toggle label="Also the domain itself" text={`Matches ${value.trim().slice(2)} as well.`} checked={apex} onChange={setApex} />}
      <Field label="Comment (optional)"><input value={comment} onChange={(e) => setComment(e.target.value)} /></Field>
      {!complete && (!old || keyOf(kind, old) !== keyOf(kind, made())) && <p className="small muted">Not all entries are loaded, so this one may be in the list already. Then it is replaced.</p>}
    </EditDialog>
  );
}

function ManyDialog({ kind, path, name, now, refresh, used, onClose }: { kind: Kind; path: string; name: string; now?: Loaded; refresh: unknown[][]; used: boolean; onClose: () => void }) {
  const account = useAccount(), words = KINDS[kind], [text, setText] = useState(''), [how, setHow] = useState<'add' | 'replace'>('add'), read = useMemo(() => readMany(kind, text), [kind, text]);
  // Only as many as the page has loaded. Before anything is sent, all of them are read.
  const known = useMemo(() => merge(kind, read.entries, now?.entries ?? []).known, [now, kind, read]), dropped = read.entries.filter((e) => e.redirect && losesQuery(e.redirect)).length;
  const facts = [`${exact(read.entries.length)} ${read.entries.length === 1 ? words.one : words.many}`, known > 0 && `${now?.more ? 'at least ' : ''}${exact(known)} of them ${known === 1 ? 'is' : 'are'} in the list already`, read.twice > 0 && `${num(read.twice)} ${read.twice === 1 ? 'line stands' : 'lines stand'} twice`, dropped > 0 && `in ${num(dropped)}, the query string of the visitor replaces the one in the new address`].filter(Boolean).join(', ');
  const here = useHere(), [reading, setReading] = useState(false), [failed, setFailed] = useState<string | null>(null), busy = useRef(false), ready = useRef({ entries: [] as Entry[], how });
  /** Compares with the whole list as it is now, so that the question is right however long it is. */
  const sure = async (entries: Entry[]) => {
    if (busy.current) return false;
    busy.current = true;
    setReading(true);
    setFailed(null);
    try {
      const merged = merge(kind, entries, await loadAll(path)), question = manyQuestion(how, kind, name, merged, used);
      // Reading a long list takes a while, and the window can be closed in that time.
      if (!here.current) return false;
      setReading(false);
      // What was asked about is what is sent, whatever is chosen in the meantime.
      ready.current = { entries: merged.entries, how };
      return !question || (await ask({ ...question, typeToConfirm: how === 'replace' && merged.gone ? confirmWord(name) : undefined }));
    } catch (e) {
      setFailed(`Nothing was sent, because the list could not be read. ${explain(e, NEEDS)}`);
      return false;
    } finally {
      busy.current = false;
      setReading(false);
    }
  };
  return (
    <EditDialog<Entry[]>
      wide title={`Add many ${words.many}`} action={how === 'add' ? 'Add to the list' : 'Replace the list'} success={how === 'add' ? 'The entries are in the list' : 'The list was replaced'} needs={NEEDS} refresh={refresh} onClose={onClose}
      problem={() => (read.problems.length ? `${num(read.problems.length)} ${read.problems.length === 1 ? 'line has' : 'lines have'} a problem. Correct ${read.problems.length === 1 ? 'it' : 'them'}, or take ${read.problems.length === 1 ? 'it' : 'them'} out.` : read.entries.length ? null : 'Enter at least one line.')}
      body={() => read.entries.map((e) => bodyOf(kind, e))} sure={sure}
      save={async () => { await finished(account.id, (await call<{ operation_id: string }>({ method: ready.current.how === 'add' ? 'POST' : 'PUT', path, body: ready.current.entries.map((e) => bodyOf(kind, e)) })).result); }}
    >
      <Segmented label="What to do" value={how} onChange={setHow} options={[['add', 'Add to the list'], ['replace', 'Replace the whole list']]} />
      <Field label="Entries" hint={`${words.format}${kind === 'redirect' ? '' : ' Entries that are in the list already keep their comment if their line has none.'}`}><textarea className="mono" rows={9} value={text} placeholder={words.example} spellCheck={false} onChange={(e) => setText(e.target.value)} /></Field>
      <Field label="Or read them from a file"><FileInput accept=".csv,.txt" onChange={async (e) => { const file = e.target.files?.[0]; if (file) setText(await file.text()); }} /></Field>
      {text.trim() && <p className="muted" role="status">{reading ? 'Reading what is in the list now' : `${facts}.`}</p>}
      <FormError error={failed} />
      {read.problems.length > 0 && <div className="ls-problems" role="status">{read.problems.slice(0, 20).map((p) => <div key={p.line}><b>Line {exact(p.line)}</b><span className="mono break">{p.text.slice(0, 120)}</span><span>{p.problem}</span></div>)}{read.problems.length > 20 && <div>and {num(read.problems.length - 20)} more</div>}</div>}
    </EditDialog>
  );
}
