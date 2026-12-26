import { ArrowDown, ArrowUp, Clock, Cloud, CloudOff, Copy, Download, FileText, Info, LoaderCircle, Pencil, Plus, Radar, Replace, Sheet, Trash2, TriangleAlert, Upload } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useAccount } from '../lib/account';
import { bridge, call, copy, enc, explain, get, saveAs, useAction, useApi } from '../lib/api';
import { batches, changeOf, CSV_COLUMNS, csvRow, type CsvImport, emptyForm, formError, fromCsv, fromRecord, fullName, hasPriority, PROXIABLE, shortName, SIMPLE, STRUCTURED, toBody, TYPES, type RecordForm } from '../lib/dns';
import { ownerOf, TTLS } from '../lib/dns-many';
import { commentLimit, hiddenBy, isHidden, isPaid, keepForm, NEARLY_FULL, nextSort, readTags, sameRecord, shadowNote, showTag, sorted, tagsProblem, typeChange, type Sort, type SortKey } from '../lib/dns-record';
import type { DnsSettings } from '../lib/domain';
import { num, ttl } from '../lib/format';
import { useKept } from '../lib/kept';
import { usePins } from '../lib/pins';
import { changedSince, toCsv } from '../lib/resource';
import type { DnsRecord, Zone } from '../lib/types';
import { ascii } from '../lib/tunnel';
import { useWantedRow } from '../lib/wanted';
import { FileInput } from '../ui/file-input';
import { ask, Async, Badge, Button, Card, Dialog, Empty, ErrorBox, Field, FormError, IconButton, SearchBox, Segmented, Switch } from '../ui/kit';
import { RowPin } from '../ui/pin';
import { toast } from '../ui/toast';
import { askDnsOnly, count, listOf, ManyDialog, STOPPED, type ManyKind } from './dns-many';
import './zone.css';

const PAGE = 200;

/** The list that a pin can point into. */
const RECORDS = 'dns-records', HIDDEN = 'hidden';
const COLUMNS: [SortKey, string][] = [['type', 'Type'], ['name', 'Name'], ['content', 'Value'], ['proxied', 'Proxy'], ['ttl', 'TTL']];
/** A record to begin with, that another page asks for. */
export const useNewRecord = (zone: Zone) => useKept<{ name: string; type?: string } | null>(['dns-new', zone.id], null);

export function Dns({ zone }: { zone: Zone }) {
  const path = `/zones/${zone.id}/dns_records`;
  const key = ['dns', zone.id];
  const records = useApi(key, () => listOf(zone, true));
  const [sort, setSort] = useState<Sort | null>(null), [asked, setAsked] = useNewRecord(zone), [start, setStart] = useState<typeof asked>(null);
  const [text, setText] = useState('');
  const [type, setType] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<DnsRecord | 'new' | null>(null);
  const [dialog, setDialog] = useState<'import' | 'export' | 'scan' | null>(null);
  /** The same change for all of the selected records. */
  const [many, setMany] = useState<{ kind: ManyKind; ids: Set<string> } | null>(null);
  const pins = usePins(useAccount().id);
  useWantedRow(RECORDS, { rows: records.data, loading: records.isFetching, idOf: (r) => r.id, noun: 'record' }, setEditing);
  useEffect(() => {
    if (!asked) return;
    setStart(asked);
    setEditing('new');
    // Asked for once. Another visit begins without it.
    setAsked(() => null);
  }, [asked]);
  const close = () => { setEditing(null); setStart(null); };
  const heading = useRef<HTMLHeadingElement>(null), gone = useRef(false);
  useEffect(() => {
    // The button that had the focus went away with its row, or with the selection.
    if (gone.current && document.activeElement === document.body) heading.current?.focus();
    gone.current = false;
  }, [records.data]);
  const usage = useApi(['dns-usage', zone.id], () => get<{ record_quota: number; record_usage: number }>(`${path}/usage`));

  const proxy = useAction((r: DnsRecord) => call({ method: 'PATCH', path: `${path}/${enc(r.id)}`, body: { proxied: !r.proxied } }), {
    success: (r) => `${shortName(r.name, zone.name)} is ${r.proxied ? 'now DNS only' : 'now proxied'}`,
    refresh: [key], needs: 'DNS Write',
  });
  const remove = useAction((r: DnsRecord) => call({ method: 'POST', path: `${path}/batch`, body: { deletes: [{ id: r.id }] } }), {
    success: 'Record deleted', refresh: [key, ['dns-usage', zone.id]], needs: 'DNS Write',
  });
  const counts = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of records.data ?? []) map.set(r.type, (map.get(r.type) ?? 0) + 1);
    return [...map].sort(([a], [b]) => a.localeCompare(b));
  }, [records.data]);
  const hidden = useMemo(() => new Set(records.data?.filter(isHidden).map((r) => r.id)), [records.data]), { record_quota: quota = 0, record_usage: used = 0 } = usage.data ?? {};

  const askRemove = async (r: DnsRecord) => {
    const yes = await ask({
      title: 'Delete this record?',
      body: <><div className="mono">{r.type} {r.name}</div><p style={{ marginTop: 10 }}>Visitors and services that rely on it stop resolving once caches expire.</p></>,
      action: 'Delete record',
    });
    if (!yes) return;
    gone.current = true;
    remove.mutate(r, { onError: () => { gone.current = false; } });
  };

  return (
    <div className="stack">
      <Card
        title={<h2 ref={heading} tabIndex={-1}>Records</h2>}
        actions={
          <>
            <SearchBox value={text} onChange={(v) => { setText(v); setLimit(PAGE); }} placeholder="Filter by name or value" />
            <Button onClick={() => setDialog('import')}><Upload size={14} /> Import</Button>
            <Button onClick={() => setDialog('export')} disabled={!records.data?.length}><Download size={14} /> Export</Button>
            <Button kind="primary" onClick={() => setEditing('new')}><Plus size={15} /> Add record</Button>
          </>
        }
      >
        {counts.length > 1 && (
          <div className="type-filter" role="group" aria-label="Record type">
            {[['', records.data!.length] as const, ...counts, ...(hidden.size ? [[HIDDEN, hidden.size] as const] : [])].map(([t, n]) => <button key={t} aria-pressed={type === t} onClick={() => { setType(type === t ? '' : t); setLimit(PAGE); }}>{t === HIDDEN ? 'Not used' : t || 'All'} <span>{num(n)}</span></button>)}
          </div>
        )}
        {quota > 0 && used / quota >= NEARLY_FULL && <div className="warn-box dns-full"><TriangleAlert size={16} /><span>{used >= quota ? `All ${num(quota)} records of your plan are used, so no more can be added.` : `${num(used)} of the ${num(quota)} records of your plan are used.`} Delete some that nobody needs, or change the plan.</span></div>}
        <Async query={records} rows={8} needs="DNS Read">
          {(all) => {
            const words = text.toLowerCase().trim();
            const list = sorted(all.filter((r) => (!type || (type === HIDDEN ? hidden.has(r.id) : r.type === type)) && (!words || `${r.name} ${r.content ?? ''} ${r.comment ?? ''} ${r.tags?.join(' ') ?? ''}`.toLowerCase().includes(words))), sort);
            const picked = list.filter((r) => selected.has(r.id));
            const proxiable = picked.filter((r) => r.proxiable && PROXIABLE.has(r.type));
            const open = (kind: ManyKind) => setMany({ kind, ids: new Set(picked.map((r) => r.id)) });
            const more = list.length > limit && <Button onClick={() => setLimit(limit + PAGE)}>Show more</Button>;
            if (!all.length) return <Empty title="No DNS records yet" action={<Button onClick={() => setDialog('scan')}><Radar size={14} /> Find my records</Button>}>Add a record to point this domain somewhere, or let Cloudflare look for the records that your current DNS provider answers with.</Empty>;
            if (!list.length) return <Empty title="No record matches">Change the filter to see other records.</Empty>;
            return (
              <>
                <div className="table-wrap">
                  <table className="dns-table">
                    <thead>
                      <tr>
                        <th style={{ width: 44 }}>
                          <input type="checkbox" aria-label={list.length === all.length ? 'Select all records' : 'Select all records that match'} checked={picked.length === list.length} ref={(el) => { if (el) el.indeterminate = picked.length > 0 && picked.length < list.length; }} onChange={(e) => setSelected(new Set(e.target.checked ? list.map((r) => r.id) : []))} />
                        </th>
                        {COLUMNS.map(([id, label]) => <th key={id} aria-sort={sort?.key === id ? (sort.down ? 'descending' : 'ascending') : 'none'}><button type="button" onClick={() => setSort(nextSort(sort, id))}>{label}{sort?.key === id && (sort.down ? <ArrowDown size={12} /> : <ArrowUp size={12} />)}</button></th>)}
                        <th><span className="sr">Actions</span></th>
                      </tr>
                    </thead>
                    <tbody>
                      {list.slice(0, limit).map((r) => (
                        <tr key={r.id}>
                          <td>
                            <input type="checkbox" aria-label={`Select ${r.type} ${r.name}`} checked={selected.has(r.id)} onChange={(e) => {
                              const next = new Set(selected);
                              if (e.target.checked) next.add(r.id);
                              else next.delete(r.id);
                              setSelected(next);
                            }} />
                          </td>
                          <td><span className="tag">{r.type}</span></td>
                          <td className="mono">
                            <div className="cell" title={r.name}>{shortName(r.name, zone.name)}</div>
                            {!!r.tags?.length && <div className="cell dns-tags" title={r.tags.map(showTag).join(', ')}>{r.tags.map((t) => <span key={t} className="tag plain">{showTag(t)}</span>)}</div>}
                          </td>
                          <td className="mono">
                            <div className="cell" title={r.content}>{hasPriority(r.type) && <span className="faint">{r.priority} </span>}{r.content}</div>
                            {r.comment && <div className="cell small muted" style={{ fontFamily: 'var(--sans)' }} title={r.comment}>{r.comment}</div>}
                            {hidden.has(r.id) && <div className="cell small dns-hidden" title={`NS records hand ${hiddenBy(r, all) ?? 'this name'} to other nameservers. This record only counts if you delete them.`}>Not used, because {hiddenBy(r, all) ?? 'the name'} is with other nameservers</div>}
                            {!!r.meta?.shadowed_records_count && <div className="cell small dns-hidden">Hides {num(r.meta.shadowed_records_count)}{r.meta.shadowed_records_count >= 10_000 && '+'} {r.meta.shadowed_records_count === 1 ? 'record' : 'records'} below it</div>}
                          </td>
                          <td>
                            {PROXIABLE.has(r.type) && (
                              <button className={`proxy ${r.proxied ? 'on' : ''}`} disabled={!r.proxiable || (proxy.isPending && proxy.variables?.id === r.id)} title={r.proxiable ? (r.proxied ? 'Switch to DNS only' : 'Switch to proxied') : 'Cloudflare cannot proxy this record'} onClick={async () => { if (!r.proxied || await askDnsOnly([r])) proxy.mutate(r); }}>
                                {r.proxied ? <Cloud size={15} fill="currentColor" /> : <CloudOff size={15} />} {r.proxied ? 'Proxied' : 'DNS only'}
                              </button>
                            )}
                          </td>
                          <td className="muted">{ttl(r.ttl)}</td>
                          <td className="end">
                            <RowPin pin={{ name: r.name, to: ['zones', zone.id, 'dns'], note: `${r.type} record`, row: { list: RECORDS, id: r.id } }} pins={pins} />
                            <IconButton label={`Edit record ${shortName(r.name, zone.name)}, ${r.type}`} title="Edit record" onClick={() => setEditing(r)}><Pencil size={14} /></IconButton>
                            <IconButton label={`Delete record ${shortName(r.name, zone.name)}, ${r.type}`} title="Delete record" danger onClick={() => askRemove(r)}><Trash2 size={14} /></IconButton>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className={`table-foot ${picked.length ? 'many-foot' : ''}`}>
                  {picked.length ? (
                    <>
                      <div className="row wrap"><span>{num(picked.length)} selected{picked.length > limit && ', also those further down'}</span>{more}</div>
                      <div className="row wrap">
                        {proxiable.some((r) => !r.proxied) && <Button onClick={() => open('proxied')}><Cloud size={14} /> Proxy</Button>}
                        {proxiable.some((r) => r.proxied) && <Button onClick={() => open('dns-only')}><CloudOff size={14} /> DNS only</Button>}
                        <Button onClick={() => open('ttl')}><Clock size={14} /> Change TTL</Button>
                        <Button onClick={() => open('replace')}><Replace size={14} /> Replace text</Button>
                        <Button kind="danger" onClick={() => open('delete')}><Trash2 size={14} /> Delete selected</Button>
                      </div>
                    </>
                  ) : (
                    <><span>{list.length === all.length ? `${num(all.length)} records` : `${num(list.length)} of ${num(all.length)} records`}{!!quota && `. Your plan allows ${num(quota)}.`}</span>{more}</>
                  )}
                </div>
              </>
            );
          }}
        </Async>
      </Card>
      <Dnssec zone={zone} />
      {many && <ManyDialog zone={zone} kind={many.kind} ids={many.ids} all={records.data ?? []} onClose={() => setMany(null)} onDone={() => { gone.current = true; setMany(null); setSelected(new Set()); }} />}
      {editing && <RecordDialog zone={zone} record={editing === 'new' ? null : editing} all={records.data ?? []} start={start ?? undefined} onClose={close} />}
      {dialog === 'import' && <ImportDialog zone={zone} existing={records.data ?? []} onScan={() => setDialog('scan')} onClose={() => setDialog(null)} />}
      {dialog === 'export' && <ExportDialog zone={zone} records={records.data ?? []} onClose={() => setDialog(null)} />}
      {dialog === 'scan' && <ScanDialog zone={zone} onClose={() => setDialog(null)} />}
    </div>
  );
}

/** What happens when a record gets another type. */
const replaceText = (atOnce: boolean) => (atOnce
  ? 'Cloudflare cannot keep both records at one name. So the old one is deleted and the new one added in one step. For some seconds, a few visitors may get no answer.'
  : 'Cloudflare makes a new record for this. It is added first, and only then the old one is deleted, so the name always has an answer.');
const clashText = (clash: DnsRecord[], zone: string) => (clash.length ? `A CNAME record must be the only A, AAAA or CNAME record at its name. ${shortName(clash[0].name, zone)} also has: ${clash.slice(0, 3).map((r) => `${r.type} ${r.content}`).join(', ')}${clash.length > 3 ? ` and ${clash.length - 3} more` : ''}. Delete ${clash.length === 1 ? 'it' : 'them'} first.` : null);

function RecordDialog({ zone, record, all, start, onClose }: { zone: Zone; record: DnsRecord | null; all: DnsRecord[]; /** For a new record. */ start?: { name: string; type?: string }; onClose: () => void }) {
  const paid = isPaid(zone), extras = { ...((paid || record?.tags?.length) && { tags: record?.tags ?? [] }), flatten: record?.settings?.flatten_cname === true };
  const [form, setForm] = useState<RecordForm>(() => ({ ...(record ? fromRecord(record, zone.name) : { ...emptyForm(TYPES.includes(start?.type ?? '') ? start!.type : undefined), name: start?.name ?? '' }), ...extras }));
  const [tags, setTags] = useState(() => (record?.tags ?? []).map(showTag).join('\n'));
  const [error, setError] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const set = (patch: Partial<RecordForm>) => {
    setError(null);
    setForm((f) => ({ ...f, ...patch }));
  };
  const save = useAction(
    async (body: Record<string, unknown>) => {
      const path = `/zones/${zone.id}/dns_records`;
      if (!record) return call({ method: 'POST', path, body });
      const one = `${path}/${enc(record.id)}`;
      // The parts of a value are replaced together, and so are all tags. None of them may have been changed elsewhere.
      const whole = Object.fromEntries(['data', 'tags', 'settings'].filter((k) => k in body).map((k) => [k, body[k]]));
      if (Object.keys(whole).length && changedSince(record, await get<DnsRecord>(one), whole, {})) throw new Error('This record was changed elsewhere after you opened it. Close this window and open the record again, so that the other change is not lost.');
      return call({ method: 'PATCH', path: one, body });
    },
    { success: record ? 'Record saved' : 'Record added', refresh: [['dns', zone.id], ['dns-usage', zone.id]], needs: 'DNS Write', onDone: onClose },
  );
  const other = record && form.type !== record.type ? typeChange(record, form, zone.name, all) : null;
  const swap = useAction(async () => {
    const path = `/zones/${zone.id}/dns_records`, { post, atOnce } = other!, gone = { deletes: [{ id: record!.id }] };
    if (!sameRecord(record!, await get<DnsRecord>(`${path}/${enc(record!.id)}`))) throw new Error('This record was changed elsewhere after you opened it. Close this window and open the record again, so that the other change is not lost.');
    const said = () => toast.ok('Record replaced');
    if (atOnce) return call({ method: 'POST', path: `${path}/batch`, body: { ...gone, posts: [post] } }).then(said);
    await call({ method: 'POST', path, body: post });
    // The new record answers by now. Trying again would add it twice, so the window closes in any case.
    return call({ method: 'POST', path: `${path}/batch`, body: gone }).then(said, (e) => toast.error(`The new record is there, but the old one could not be deleted, so both are used. Delete the ${record!.type} record ${shortName(record!.name, zone.name)} in the list. ${explain(e, 'DNS Write')}`));
  }, { refresh: [['dns', zone.id], ['dns-usage', zone.id]], needs: 'DNS Write', onDone: onClose });
  const submit = async () => {
    const problem = formError(form) ?? tagsProblem(form.tags ?? []) ?? (other && (ownerOf(record!, { workers: new Map(), mail: [] }, zone.name) ?? clashText(other.clash, zone.name)));
    setTries((n) => n + 1);
    if (problem) return setError(problem);
    if (other) {
      const bare = record!.proxied && other.post.proxied !== true;
      if (await ask({ title: `Replace the ${record!.type} record by a ${form.type} record?`, body: <><p>{replaceText(other.atOnce)}</p>{bare && <p style={{ marginTop: 10 }}>The new record is not proxied. Everyone can then see the address behind it, and caching, security rules and Cloudflare’s certificate no longer apply.</p>}</>, action: 'Replace record', safe: !other.atOnce && !bare })) swap.mutate();
      return;
    }
    // Only what was changed is sent, so that nothing else is replaced by what this window showed when it was opened.
    const body = record ? changeOf(record, form, zone.name) : toBody(form, zone.name);
    if (!body) return onClose();
    if (!record?.proxied || body.proxied !== false || await askDnsOnly([record])) save.mutate(body);
  };
  const busy = save.isPending || swap.isPending, locked = !!record && (!TYPES.includes(record.type) || !!record.meta?.read_only || record.locked === true);
  // Cloudflare flattens some names always, and all of them if that is chosen for the domain.
  const settings = useApi(['dns-settings', zone.id], () => get<DnsSettings>(`/zones/${zone.id}/dns_settings`), { enabled: paid && form.type === 'CNAME' });
  const canFlatten = paid && form.type === 'CNAME' && !form.proxied && fullName(form.name, zone.name) !== ascii(zone.name) && settings.data?.flatten_all_cnames !== true;
  const shadow = form.name.trim() ? shadowNote(form, zone.name, all, record?.id) : null;
  const choose = (type: string) => { setError(null); setForm({ ...keepForm(record && type === record.type ? fromRecord(record, zone.name) : emptyForm(type), form), flatten: extras.flatten }); };
  const fields = STRUCTURED[form.type];
  const simple = SIMPLE[form.type];
  const proxiable = PROXIABLE.has(form.type);
  const proxied = proxiable && form.proxied;

  return (
    <Dialog
      title={record ? `Edit ${record.type} record` : 'Add DNS record'}
      stay={busy}
      onClose={() => { if (!busy) onClose(); }}
      onSubmit={submit}
      footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={busy}>{other ? 'Replace record' : record ? 'Save record' : 'Add record'}</Button></>}
    >
      <div className="cols" style={{ gridTemplateColumns: '130px 1fr' }}>
        <Field label="Type">
          <select value={form.type} disabled={locked} onChange={(e) => choose(e.target.value)}>
            {(record && !TYPES.includes(record.type) ? [record.type] : TYPES).map((t) => <option key={t}>{t}</option>)}
          </select>
        </Field>
        <Field label="Name" hint="Use @ for the domain itself">
          <input className="mono" value={form.name} placeholder={form.type === 'SRV' ? '_service._tcp' : 'www'} spellCheck={false} onChange={(e) => set({ name: e.target.value })} />
        </Field>
      </div>
      {other && <div className="note-box"><Info size={16} /><span>{replaceText(other.atOnce)}</span></div>}
      {shadow && <div className="warn-box"><TriangleAlert size={16} /><span className="break">{shadow}</span></div>}
      {hasPriority(form.type) && <Field label="Priority" hint="Lower numbers are tried first"><input inputMode="numeric" value={form.priority} onChange={(e) => set({ priority: e.target.value })} /></Field>}
      {simple && (
        <Field label={simple.label}>
          {form.type === 'TXT'
            ? <textarea rows={3} value={form.content} placeholder={simple.placeholder} spellCheck={false} onChange={(e) => set({ content: e.target.value })} />
            : <input className="mono" value={form.content} placeholder={simple.placeholder} spellCheck={false} onChange={(e) => set({ content: e.target.value })} />}
        </Field>
      )}
      {fields && (
        <div className="cols">
          {fields.map((f) => (
            // Text such as a host name or a fingerprint is long, so it takes the whole width.
            <div key={f.key} className={f.type === 'text' ? 'whole' : undefined}>
              <Field label={f.label}>
                {f.options ? (
                  <select value={form.data[f.key]} onChange={(e) => set({ data: { ...form.data, [f.key]: e.target.value } })}>{f.options.map((o) => <option key={o}>{o}</option>)}</select>
                ) : (
                  <input className="mono" inputMode={f.type === 'number' ? 'numeric' : undefined} value={form.data[f.key] ?? ''} spellCheck={false} onChange={(e) => set({ data: { ...form.data, [f.key]: e.target.value } })} />
                )}
              </Field>
            </div>
          ))}
        </div>
      )}
      {!simple && !fields && <p className="muted">The value of {form.type} records cannot be edited here. You can change the name, TTL and comment, or use the API explorer.</p>}
      {proxiable && (
        <div className="row between">
          <div><strong>Proxy through Cloudflare</strong><p className="muted small">Hides the target address and turns on caching and protection</p></div>
          <Switch label="Proxy through Cloudflare" checked={form.proxied} onChange={(v) => set({ proxied: v })} />
        </div>
      )}
      <div className="cols">
        <Field label="TTL">
          <select value={proxied ? 1 : form.ttl} disabled={proxied} onChange={(e) => set({ ttl: Number(e.target.value) })}>
            {[...new Set([...TTLS, form.ttl])].sort((a, b) => a - b).map((s) => <option key={s} value={s}>{ttl(s)}</option>)}
          </select>
        </Field>
        <Field label="Comment (optional)"><input value={form.comment} maxLength={commentLimit(zone)} onChange={(e) => set({ comment: e.target.value })} /></Field>
      </div>
      {canFlatten && (
        <div className="row between">
          <div><strong>Answer with the address</strong><p className="muted small">Visitors get the IP address behind the target instead of its name. Services that look for this CNAME record no longer find it.</p></div>
          <Switch label="Answer with the address" checked={form.flatten === true} onChange={(v) => set({ flatten: v })} />
        </div>
      )}
      {form.tags && <Field label="Tags (optional)" hint="For your own order, one for each line, such as owner:web or shop. Only members of the account see them."><textarea rows={3} value={tags} spellCheck={false} onChange={(e) => { setTags(e.target.value); set({ tags: readTags(e.target.value) }); }} /></Field>}
      <FormError error={error} attempt={tries} />
    </Dialog>
  );
}

/* ---------- Import, export and scan ---------- */

function ExportDialog({ zone, records, onClose }: { zone: Zone; records: DnsRecord[]; onClose: () => void }) {
  const csv = async () => {
    const res = await bridge.saveText(toCsv([CSV_COLUMNS, ...records.map(csvRow)]), `${zone.name}.csv`);
    if (res?.ok) toast.ok(`Saved to ${res.path}`);
    else if (res) toast.error(res.error ?? 'Could not save the file');
  };
  return (
    <Dialog title="Export DNS records" onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      <div className="choice">
        <span className="chip-icon"><FileText size={15} /></span>
        <div className="grow"><strong className="label">Zone file</strong><p className="muted small">The format that other DNS providers read (BIND). Good as a backup.</p></div>
        <Button onClick={() => saveAs({ path: `/zones/${zone.id}/dns_records/export` }, `${zone.name}.txt`, 'DNS Read')}>Save zone file</Button>
      </div>
      <div className="choice">
        <span className="chip-icon"><Sheet size={15} /></span>
        <div className="grow"><strong className="label">CSV</strong><p className="muted small">For spreadsheets. You can change the file and import it again. The ID at the end of a line says which record it changes. Records whose lines you remove stay.</p></div>
        <Button onClick={csv}>Save CSV</Button>
      </div>
    </Dialog>
  );
}

const planned = ({ changes, records }: CsvImport) => [changes.length && `${count(changes.length, 'changed record')}`, records.length && count(records.length, 'new record')].filter(Boolean).join(' and ');
const few = (names: string[]) => (names.length > 5 ? `${names.slice(0, 5).join(', ')} and ${names.length - 5} more` : names.join(', '));
/** What an import does, with the present state of the records that it changes. */
const outcome = ({ changes, records }: CsvImport, list: DnsRecord[]) => {
  const byId = new Map(list.map((r) => [r.id, r]));
  return JSON.stringify([changes.map((c) => [c, csvRow(byId.get(c.id as string)!)]), records]);
};

function ImportDialog({ zone, existing, onScan, onClose }: { zone: Zone; existing: DnsRecord[]; onScan: () => void; onClose: () => void }) {
  const [kind, setKind] = useState<'zone' | 'csv'>('zone');
  const [text, setText] = useState('');
  const [proxied, setProxied] = useState(false);
  const csv = useMemo(() => (kind === 'csv' && text.trim() ? fromCsv(text, zone.name, existing) : null), [kind, text, zone.name, existing]);
  const path = `/zones/${zone.id}/dns_records`;
  const stop = useRef(false);
  useEffect(() => () => { stop.current = true; }, []);
  const run = useAction(async (plan: CsvImport | null) => {
    stop.current = false;
    const done = (what: string) => { toast.ok(`${what} imported`); onClose(); };
    if (!plan) {
      await call({ method: 'POST', path: `${path}/import`, form: { file: text, proxied: String(proxied) } });
      return done('Records');
    }
    const now = await listOf(zone);
    if (stop.current) return toast.ok(STOPPED);
    if (outcome(plan, existing) !== outcome(fromCsv(text, zone.name, now), now)) throw new Error('The records of this domain were changed meanwhile, so nothing was imported. Check the new summary, then import again.');
    const steps = [...plan.changes.map((patch) => ({ patch })), ...plan.records.map((post) => ({ post }))] as { patch?: Record<string, unknown>; post?: Record<string, unknown> }[];
    let sent = 0;
    for (const some of batches(steps)) {
      if (stop.current) break;
      const patches = some.flatMap((s) => s.patch ?? []), posts = some.flatMap((s) => s.post ?? []);
      await call({ method: 'POST', path: `${path}/batch`, body: { ...(patches.length && { patches }), ...(posts.length && { posts }) } }).catch((error) => {
        throw new Error(`${sent ? `Only the first ${sent} of ${steps.length} changes were imported.` : 'Nothing was imported.'} ${explain(error, 'DNS Write')}`);
      });
      sent += some.length;
    }
    if (sent === steps.length) done(planned(plan));
    else toast.ok(`Stopped. The first ${num(sent)} of ${num(steps.length)} changes were imported`);
  }, { refresh: [['dns', zone.id], ['dns-usage', zone.id]], needs: 'DNS Write' });
  // A zone file is one request, so there is nothing to stop.
  const busy = run.isPending, parts = busy && !!run.variables;
  const submit = async () => {
    const off = new Set(csv?.changes.filter((c) => c.proxied === false).map((c) => c.id));
    const bare = existing.filter((r) => r.proxied && off.has(r.id));
    if (!bare.length || await askDnsOnly(bare)) run.mutate(csv);
  };
  const read = async (file?: File) => {
    if (!file) return;
    if (/\.csv$/i.test(file.name)) setKind('csv');
    setText(await file.text());
  };
  return (
    <Dialog
      wide title="Import DNS records" stay={busy} onClose={() => { if (!busy) onClose(); }} onSubmit={submit}
      footer={<><Button className="left" disabled={busy} onClick={onScan}><Radar size={14} /> Find my records</Button><Button disabled={busy && !parts} onClick={() => { if (parts) stop.current = true; else onClose(); }}>{parts ? 'Stop' : 'Cancel'}</Button><Button type="submit" kind="primary" busy={busy} disabled={csv ? !planned(csv) : kind === 'csv' || !text.trim()}>Import records</Button></>}
    >
      {/* A segmented button is a submit button, so it would start the import. */}
      <div onClick={(e) => e.preventDefault()}><Segmented label="Format" value={kind} onChange={setKind} options={[['zone', 'Zone file'], ['csv', 'CSV']]} /></div>
      <Field label={kind === 'zone' ? 'Choose a zone file (BIND), or paste its contents' : 'Choose a CSV file, or paste its contents'} hint={kind === 'csv' ? `The first line names the columns: ${CSV_COLUMNS.join(', ')}. Only the first three are needed. A line with the ID of a record changes that record, all others are new.` : undefined}>
        <FileInput accept={kind === 'zone' ? '.txt,.zone,.db,.bind' : '.csv,.tsv,.txt'} onChange={(e) => read(e.target.files?.[0])} />
      </Field>
      <textarea rows={9} aria-label={kind === 'zone' ? 'Zone file contents' : 'CSV contents'} value={text} spellCheck={false} placeholder={kind === 'zone' ? 'www  300  IN  A  203.0.113.10' : 'type,name,content,ttl\nA,www,203.0.113.10,auto'} onChange={(e) => setText(e.target.value)} />
      {kind === 'zone' && <div className="row between"><strong className="label">Proxy imported records where possible</strong><Switch label="Proxy imported records where possible" checked={proxied} onChange={setProxied} /></div>}
      {csv && (
        <div className="inset" role="status">
          <strong className="label">{planned(csv) || 'Nothing to import'}</strong>
          {csv.known > 0 && <p className="muted small">{csv.known} {csv.known === 1 ? 'line is' : 'lines are'} left out, because the record is like this already.</p>}
          {csv.clash.length > 0 && <p className="small break" style={{ color: 'var(--bad-ink)' }}>{few(csv.clash)}: a CNAME record must be the only A, AAAA or CNAME record with its name. Cloudflare may refuse the import.</p>}
          {csv.beside.length > 0 && <p className="small break">{few(csv.beside)}: a record of this type exists already with another value. Both will be used. To change the old one instead, give the line its ID.</p>}
          {csv.problems.slice(0, 5).map((p) => <p key={p} className="small break" style={{ color: 'var(--bad-ink)' }}>{p}</p>)}
          {csv.problems.length > 5 && <p className="small muted">and {csv.problems.length - 5} more lines with problems. They are left out.</p>}
        </div>
      )}
    </Dialog>
  );
}

/** Cloudflare looks for common records in the background. Nothing is added until the user agrees. */
function ScanDialog({ zone, onClose }: { zone: Zone; onClose: () => void }) {
  const path = `/zones/${zone.id}/dns_records/scan`;
  const [scan, setScan] = useState<'starting' | 'running' | Error>('starting');
  const found = useApi(['dns-scan', zone.id], () => get<DnsRecord[]>(`${path}/review`), { enabled: scan === 'running', poll: 3000 });
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const [waited, setWaited] = useState(false);
  const start = () => {
    setScan('starting');
    call({ method: 'POST', path: `${path}/trigger` }).then(() => setScan('running'), setScan);
  };
  useEffect(() => {
    start();
    const timer = setTimeout(() => setWaited(true), 15_000);
    return () => clearTimeout(timer);
    // Runs once, because every start asks Cloudflare for a new scan.
  }, []);
  const list = found.data ?? [];
  const accepts = list.filter((r) => !skip.has(r.id));
  const add = useAction(() => call({ method: 'POST', path: `${path}/review`, body: { accepts, rejects: list.filter((r) => skip.has(r.id)).map(({ id }) => ({ id })) } }), {
    success: `${accepts.length} ${accepts.length === 1 ? 'record' : 'records'} added`,
    refresh: [['dns', zone.id], ['dns-usage', zone.id]],
    onDone: onClose, needs: 'DNS' });
  return (
    <Dialog wide title="Find my records" stay={add.isPending} onClose={() => { if (!add.isPending) onClose(); }} onSubmit={() => add.mutate()} footer={<><Button disabled={add.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={add.isPending} disabled={!accepts.length}>{accepts.length ? `Add ${accepts.length} ${accepts.length === 1 ? 'record' : 'records'}` : 'Add records'}</Button></>}>
      <p className="muted">Cloudflare asks your current DNS provider for common names. It cannot know all of them, so compare the result with the list at your provider before you change the nameservers.</p>
      {scan instanceof Error || found.error ? <ErrorBox bare error={scan instanceof Error ? scan : found.error!} retry={start} needs="DNS Write" /> : (
        <div className="row small muted" role="status"><LoaderCircle size={14} className="spin" /> {list.length ? 'Still looking. More records may appear.' : waited ? 'Nothing found so far. You can close this and look again later.' : 'Looking for records.'}</div>
      )}
      {list.length > 0 && (
        <div className="inset flush scroll">
          <table className="plain">
            <thead><tr><th style={{ width: 40 }}><span className="sr">Add</span></th><th>Type</th><th>Name</th><th>Value</th></tr></thead>
            <tbody>
              {list.map((r) => (
                <tr key={r.id}>
                  <td><input type="checkbox" aria-label={`Add ${r.type} ${r.name}`} checked={!skip.has(r.id)} onChange={() => { const next = new Set(skip); if (!next.delete(r.id)) next.add(r.id); setSkip(next); }} /></td>
                  <td><span className="tag">{r.type}</span></td>
                  <td className="mono break">{shortName(r.name, zone.name)}</td>
                  <td className="mono break">{hasPriority(r.type) && <span className="faint">{r.priority} </span>}{r.content}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Dialog>
  );
}

/* ---------- DNSSEC ---------- */

interface DnssecState {
  status: string;
  ds?: string | null;
  key_tag?: number | null;
  algorithm?: string | null;
  digest_type?: string | null;
  digest_algorithm?: string | null;
  digest?: string | null;
  public_key?: string | null;
  flags?: number | null;
}

function Dnssec({ zone }: { zone: Zone }) {
  const key = ['dnssec', zone.id];
  const query = useApi(key, () => get<DnssecState>(`/zones/${zone.id}/dnssec`));
  const toggle = useAction((on: boolean) => call({ method: 'PATCH', path: `/zones/${zone.id}/dnssec`, body: { status: on ? 'active' : 'disabled' } }), {
    success: (on) => (on ? 'DNSSEC is being turned on' : 'DNSSEC is being turned off'),
    refresh: [key], needs: 'DNS' });
  return (
    <Card title={query.error ? 'DNSSEC' : undefined}>
      <Async query={query} rows={2} needs="DNS Read">
        {(d) => {
          const on = d.status === 'active' || d.status === 'pending';
          const parts: [string, string | number | null | undefined, string?][] = [
            ['Key tag', d.key_tag], ['Algorithm', d.algorithm, d.algorithm === '13' ? 'ECDSA P-256 with SHA-256' : undefined], ['Digest type', d.digest_type, d.digest_algorithm ?? undefined], ['Flags', d.flags],
            ['DS record', d.ds], ['Digest', d.digest], ['Public key', d.public_key],
          ];
          return (
            <>
              <div className="setting">
                <div className="grow">
                  <h3>DNSSEC <Badge status={d.status} label={d.status === 'pending' ? 'Waiting for your registrar' : d.status === 'pending-disabled' ? 'Being turned off' : undefined} /></h3>
                  <p>Signs DNS answers so that they cannot be forged.</p>
                </div>
                <Switch label="DNSSEC" checked={on} disabled={toggle.isPending} onChange={async (next) => {
                  const yes = next || (await ask({ title: 'Turn off DNSSEC?', body: 'First remove the DS record at your registrar and wait for it to expire. Otherwise the domain stops resolving for many visitors.', action: 'Turn off DNSSEC' }));
                  if (yes) toggle.mutate(next);
                }} />
              </div>
              {on && d.ds && (
                <div className="ds">
                  <p className="muted">{d.status === 'pending' ? 'To finish, add this DS record where you registered the domain. Some registrars ask for the whole record, others for its parts.' : 'The DS record that has to stay at your registrar.'}</p>
                  {parts.map(([label, value, note]) => value !== undefined && value !== null && value !== '' && (
                    <button type="button" key={label} className={`ds-part ${String(value).length > 20 ? 'whole' : ''}`} title={`Copy ${label.toLowerCase().replace('ds', 'DS')}`} onClick={() => copy(String(value), `${label} copied`)}>
                      <span>{label}</span><Copy size={13} /><b><span className="mono">{value}</span> {note && <small>{note}</small>}</b>
                    </button>
                  ))}
                </div>
              )}
            </>
          );
        }}
      </Async>
    </Card>
  );
}
