import { sql as sqlLanguage, SQLite } from '@codemirror/lang-sql';
import { Compartment, Prec } from '@codemirror/state';
import { keymap, placeholder } from '@codemirror/view';
import { useQueryClient } from '@tanstack/react-query';
import { basicSetup, EditorView } from 'codemirror';
import { Database as DatabaseIcon, Download, Eye, History, MapPin, Play, Plus, Table2, Trash2, Undo2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useAccount } from '../lib/account';
import { bridge, call, copy, explain, get, getAll, useAction, useApi } from '../lib/api';
import { ago, bytes, dash, dateTime, num } from '../lib/format';
import { leave } from '../lib/leave';
import { toCsv } from '../lib/resource';
import { go, useRoute } from '../lib/route';
import { changesData, describeTable, LIST_TABLES, pageOf, quoteIdent, readShape } from '../lib/sql';
import { JURISDICTIONS, locationName } from '../lib/storage';
import type { D1Database, D1Raw } from '../lib/types';
import { ask, Async, Button, Card, CopyButton, Dialog, Empty, ErrorBox, Field, IconButton, Page, SearchBox, Segmented, Switch, Tabs } from '../ui/kit';
import { toast } from '../ui/toast';
import { guaranteed, PlaceOptions } from './r2';
import './storage.css';

interface Detail extends D1Database {
  jurisdiction?: string | null;
  running_in_region?: string | null;
  read_replication?: { mode: string } | null;
}
type Tab = 'tables' | 'console' | 'backups' | 'settings';
const TABS: [Tab, string][] = [['tables', 'Tables'], ['console', 'SQL console'], ['backups', 'Backups'], ['settings', 'Settings']];
const NEEDS = 'D1';

/** Kept in memory until the app closes, and nowhere else: statements can contain personal data. */
interface Ran { sql: string; at: number; ok: boolean; result: string }
const session = { sql: new Map<string, string>(), history: new Map<string, Ran[]>(), undo: new Map<string, string>(), deleted: [] as { id: string; name: string; account: string }[] };

export function D1({ databaseId }: { databaseId?: string }) {
  return databaseId ? <Database id={databaseId} /> : <List />;
}

function List() {
  const account = useAccount();
  const path = `/accounts/${account.id}/d1/database`;
  const key = ['d1', account.id];
  const query = useApi(key, () => getAll<Detail>(path, {}, 1000));
  const [text, setText] = useState('');
  const [form, setForm] = useState<{ name: string; place: string } | null>(null);
  const gone = session.deleted.filter((d) => d.account === account.id);
  const create = useAction(() => {
    const jurisdiction = guaranteed(form!.place);
    return call({ method: 'POST', path, body: { name: form!.name.trim(), ...(jurisdiction ? { jurisdiction } : form!.place ? { primary_location_hint: form!.place } : {}) } });
  }, { success: 'Database created', refresh: [key], needs: NEEDS, onDone: () => setForm(null) });
  const restore = useAction((d: { id: string; name: string }) => call({ method: 'POST', path: `${path}/${d.id}/undelete`, body: {} }), {
    success: (d) => `${d.name} is back`, refresh: [key], needs: NEEDS,
    onDone: (d) => { session.deleted = session.deleted.filter((x) => x.id !== d.id); },
  });
  const shown = query.data?.filter((d) => d.name.toLowerCase().includes(text.trim().toLowerCase())) ?? [];
  const add = <Button kind="primary" onClick={() => setForm({ name: '', place: '' })}><Plus size={15} /> Create database</Button>;
  return (
    <Page title="D1 databases" actions={add}>
      {gone.map((d) => (
        <div className="note-box s-note" key={d.id}><Undo2 size={15} /><span className="grow break"><b>{d.name}</b> was deleted. Cloudflare can bring it back for 7 days.</span><Button busy={restore.isPending} onClick={() => restore.mutate(d)}>Bring it back</Button></div>
      ))}
      <Card title={<><h2>Databases</h2>{!!query.data?.length && <span className="count">{num(query.data.length)}</span>}</>} actions={((query.data?.length ?? 0) > 8 || text) && <SearchBox value={text} onChange={setText} placeholder="Filter databases" />}>
        <Async query={query} rows={5} needs={NEEDS}>
          {(list) => !list.length ? <Empty title="No databases yet" action={add}>D1 is a SQLite database that Workers can query.</Empty> : !shown.length ? <Empty title={`No database is named like “${text}”`} /> : (
            <div className="table-wrap"><table>
              <thead><tr><th>Name</th><th className="num">Size</th><th>Jurisdiction</th><th>Created</th><th>ID</th></tr></thead>
              <tbody>{shown.map((d) => (
                <tr key={d.uuid}>
                  <td><div className="cell"><button className="link" onClick={() => go('d1', d.uuid)}>{d.name}</button></div></td>
                  <td className="num">{bytes(d.file_size)}</td>
                  <td className="muted">{d.jurisdiction ? (JURISDICTIONS[d.jurisdiction] ?? d.jurisdiction) : 'Any'}</td>
                  <td className="muted" title={dateTime(d.created_at)}>{ago(d.created_at)}</td>
                  <td className="mono muted"><span className="s-id">{d.uuid}</span> <CopyButton text={d.uuid} label="Copy ID" /></td>
                </tr>
              ))}</tbody>
            </table></div>
          )}
        </Async>
      </Card>
      {form && (
        <Dialog title="Create database" onClose={() => setForm(null)} onSubmit={() => create.mutate()} footer={<><Button onClick={() => setForm(null)}>Cancel</Button><Button type="submit" kind="primary" busy={create.isPending} disabled={!/^[a-zA-Z0-9][\w-]*$/.test(form.name.trim())}>Create database</Button></>}>
          <Field label="Name" hint="Letters, numbers, hyphens and underscores."><input className="mono" value={form.name} spellCheck={false} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          <Field label="Location" hint={guaranteed(form.place) ? 'The database is guaranteed to run and store its data there. It cannot be changed later.' : 'Cloudflare picks a place near you unless you choose a region. It cannot be changed later.'}><select value={form.place} onChange={(e) => setForm({ ...form, place: e.target.value })}><PlaceOptions jurisdictions={['eu', 'us', 'fedramp']} /></select></Field>
        </Dialog>
      )}
    </Page>
  );
}

/* ---------- One database ---------- */

type Run = (sql: string) => Promise<D1Raw[]>;

function Database({ id }: { id: string }) {
  const account = useAccount();
  const path = `/accounts/${account.id}/d1/database/${id}`;
  const [, , at] = useRoute();
  const tab = TABS.find(([t]) => t === at)?.[0] ?? 'tables';
  const infoKey = ['d1-database', id];
  const info = useApi(infoKey, () => get<Detail>(path));
  const run: Run = (sql) => call<D1Raw[]>({ method: 'POST', path: `${path}/raw`, body: { sql } }).then((r) => r.result ?? []);
  const tables = useApi(['d1-tables', id], async () => {
    const [res] = await run(LIST_TABLES);
    return res.results.rows.map(([name, type]) => ({ name: String(name), type: String(type) }));
  });
  const [sql, setSql] = useState(() => session.sql.get(id) ?? '');
  const edit = (text: string) => { session.sql.set(id, text); setSql(text); };
  const client = useQueryClient();
  // A statement can change rows, tables, the size, and with them the bookmark of this moment.
  const changed = () => { for (const queryKey of [['d1-tables', id], ['d1-rows', id], ['d1-shape', id], ['d1-bookmark', id], infoKey]) void client.invalidateQueries({ queryKey }); };
  const show = (t: Tab) => go('d1', id, t);
  const written = useRef('');
  const query = async (text: string) => {
    const old = sql.trim();
    const ran = session.history.get(id)?.some((h) => h.sql === old);
    if (old && !ran && old !== written.current && old !== text && !(await ask({ title: 'Replace your statement?', body: <>This statement in the SQL console was not run yet.<pre className="s-ask" style={{ marginTop: 8 }}>{old}</pre></>, action: 'Replace statement' }))) return;
    written.current = text;
    edit(text);
    show('console');
  };
  const region = info.data && (JURISDICTIONS[info.data.jurisdiction ?? ''] ?? locationName(info.data.running_in_region));
  return (
    <Page
      title={info.data?.name ?? '\u00a0'}
      back={{ label: 'D1 databases', onClick: () => go('d1') }}
      sub={info.data && (
        <div className="row wrap">
          <span className="stat-pill"><DatabaseIcon size={13} /> Size <b>{bytes(info.data.file_size)}</b></span>
          {tables.data && <span className="stat-pill"><Table2 size={13} /> Tables <b>{num(tables.data.filter((t) => t.type === 'table').length)}</b></span>}
          {region && <span className="stat-pill"><MapPin size={13} /> <b>{region}</b></span>}
        </div>
      )}
    >
      <Tabs value={tab} onChange={show} tabs={TABS} />
      {tab === 'console' ? <Console id={id} run={run} sql={sql} onSql={edit} tables={tables.data?.map((t) => t.name) ?? []} onChanged={changed} />
        : tab === 'backups' ? <Backups id={id} path={path} info={info.data} tables={tables.data?.filter((t) => t.type === 'table').map((t) => t.name) ?? []} />
        : tab === 'settings' ? <Async query={info} bare needs={NEEDS}>{(d) => <Settings id={id} path={path} info={d} infoKey={infoKey} region={region || undefined} />}</Async>
        : <Tables id={id} run={run} query={tables} onQuery={query} />}
    </Page>
  );
}

/* ---------- Tables ---------- */

function Tables({ id, run, query, onQuery }: { id: string; run: Run; query: ReturnType<typeof useApi<{ name: string; type: string }[]>>; onQuery: (sql: string) => void }) {
  const [text, setText] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const [view, setView] = useState<'rows' | 'structure'>('rows');
  const list = query.data ?? [];
  const shown = list.filter((t) => t.name.toLowerCase().includes(text.trim().toLowerCase()));
  const table = list.find((t) => t.name === picked) ?? list[0];
  if (query.data && !list.length) return <Card><Empty title="No tables yet" action={<Button onClick={() => onQuery('CREATE TABLE customers (\n  id INTEGER PRIMARY KEY,\n  email TEXT NOT NULL\n)')}>Write a CREATE TABLE statement</Button>}>Create one in the SQL console, or with a Wrangler migration.</Empty></Card>;
  return (
    <div className="s-panes">
      <Card title={list.length > 8 || text ? <SearchBox value={text} onChange={setText} placeholder="Filter tables" /> : <><h2>Tables</h2>{list.length > 0 && <span className="count">{num(list.length)}</span>}</>}>
        <Async query={query} needs={NEEDS}>
          {() => !shown.length ? <Empty title={`No table is named like “${text}”`} /> : (
            <div className="s-keys">
              {shown.map((t) => (
                <div key={t.name} className="s-key" aria-current={t === table}>
                  <button aria-current={t === table} title={t.type === 'view' ? `${t.name} (view)` : t.name} onClick={() => setPicked(t.name)}>{t.type === 'view' ? <Eye size={14} /> : <Table2 size={14} />}<span className="truncate">{t.name}</span></button>
                </div>
              ))}
            </div>
          )}
        </Async>
      </Card>
      {table && (
        <Card
          title={<h2 className="break">{table.name}</h2>}
          actions={
            <>
              <Segmented label="Show" value={view} onChange={setView} options={[['rows', 'Rows'], ['structure', 'Structure']]} />
              <Button onClick={() => onQuery(`SELECT * FROM ${quoteIdent(table.name)} LIMIT 100`)}><Play size={13} /> Query</Button>
            </>
          }
        >
          {view === 'rows' ? <Rows key={table.name} id={id} run={run} table={table.name} /> : <Structure key={table.name} id={id} run={run} table={table.name} />}
        </Card>
      )}
    </div>
  );
}

const PAGE = 50;

function Rows({ id, run, table }: { id: string; run: Run; table: string }) {
  const [page, setPage] = useState(0);
  const query = useApi(['d1-rows', id, table, page], async () => (await run(pageOf(table, page, PAGE)))[0].results, { keep: true });
  return (
    <Async query={query} rows={8} needs={NEEDS}>
      {({ columns, rows }) => (
        <>
          {rows.length ? <Grid columns={columns} rows={rows.slice(0, PAGE)} /> : <Empty title={page ? 'No more rows' : 'This table is empty'} />}
          {(page > 0 || rows.length > PAGE) && (
            <div className="table-foot">
              <span>Rows {num(page * PAGE + 1)} to {num(page * PAGE + Math.min(rows.length, PAGE))}</span>
              <span className="row"><Button disabled={!page} onClick={() => setPage(page - 1)}>Previous</Button><Button disabled={rows.length <= PAGE} onClick={() => setPage(page + 1)}>Next</Button></span>
            </div>
          )}
        </>
      )}
    </Async>
  );
}

function Structure({ id, run, table }: { id: string; run: Run; table: string }) {
  const query = useApi(['d1-shape', id, table], async () => readShape(await run(describeTable(table))));
  return (
    <Async query={query} rows={8} needs={NEEDS}>
      {({ columns, indexes, references, sql }) => (
        <div className="stack">
          <div className="table-wrap"><table>
            <thead><tr><th>Column</th><th>Type</th><th>Value needed</th><th>Default</th><th>Refers to</th></tr></thead>
            <tbody>{columns.map((c) => {
              const to = references.find((r) => r.column === c.name);
              return (
                <tr key={c.name}>
                  <td className="mono">{c.name} {c.key && <span className="tag">key</span>}{c.generated && <span className="tag plain">generated</span>}</td>
                  <td className="mono muted">{c.type || dash}</td>
                  <td>{c.required ? 'Yes' : 'No'}</td>
                  <td className="mono muted">{c.fallback ?? dash}</td>
                  <td className="mono muted">{to ? `${to.table}${to.target ? `.${to.target}` : ''}` : dash}</td>
                </tr>
              );
            })}</tbody>
          </table></div>
          {indexes.length > 0 && (
            <div className="table-wrap"><table>
              <thead><tr><th>Index</th><th>No duplicates</th><th>Made by</th></tr></thead>
              <tbody>{indexes.map((x) => <tr key={x.name}><td className="mono">{x.name}</td><td>{x.unique ? 'Yes' : 'No'}</td><td className="muted">{x.from === 'index' ? 'CREATE INDEX' : x.from === 'unique' ? 'A UNIQUE column' : 'The primary key'}</td></tr>)}</tbody>
            </table></div>
          )}
          {sql && <div className="s-sql"><div className="inset s-code"><pre>{sql}</pre></div><CopyButton text={sql} label="Copy SQL" /></div>}
        </div>
      )}
    </Async>
  );
}

const cellText = (v: unknown) => (v === null ? 'NULL' : typeof v === 'object' ? JSON.stringify(v) : String(v));

/** Result rows. Long values are cut, so a click shows the whole row. */
function Grid({ columns, rows }: { columns: string[]; rows: unknown[][] }) {
  const [open, setOpen] = useState<number | null>(null);
  const row = open === null ? undefined : rows[open];
  return (
    <>
      <div className="table-wrap s-grid">
        <table>
          <thead><tr>{columns.map((c, i) => <th key={i} className={rows.some((r) => typeof r[i] === 'number') ? 'num' : ''}>{c}</th>)}<th><span className="sr">Actions</span></th></tr></thead>
          <tbody>{rows.map((r, i) => (
            <tr key={i} onClick={() => { if (!getSelection()?.toString()) setOpen(i); }}>
              {r.map((v, j) => <td key={j} className={`mono ${v === null ? 'faint' : ''} ${typeof v === 'number' ? 'num' : ''}`}><div className="cell">{cellText(v)}</div></td>)}
              <td className="end"><IconButton label={`Show row ${i + 1}`} onClick={(e) => { e.stopPropagation(); setOpen(i); }}><Eye size={14} /></IconButton></td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      {row && (
        <Dialog wide title="Row" onClose={() => setOpen(null)} footer={<><Button className="left" onClick={() => copy(JSON.stringify(Object.fromEntries(columns.map((c, i) => [c, row[i]])), null, 2), 'Row copied')}>Copy as JSON</Button><Button kind="primary" onClick={() => setOpen(null)}>Close</Button></>}>
          <dl className="kv-list s-row">{columns.map((c, i) => <div key={i} style={{ display: 'contents' }}><dt className="mono">{c}</dt><dd className={`mono ${row[i] === null ? 'faint' : ''}`}>{cellText(row[i])}</dd></div>)}</dl>
        </Dialog>
      )}
    </>
  );
}

/* ---------- Console ---------- */

function SqlEditor({ value, onChange, onRun, tables }: { value: string; onChange: (value: string) => void; onRun: () => void; tables: string[] }) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const language = useRef(new Compartment());
  const live = useRef({ onChange, onRun });
  live.current = { onChange, onRun };
  const withTables = () => sqlLanguage({ dialect: SQLite, upperCaseKeywords: true, schema: Object.fromEntries(tables.map((t) => [t, []])) });
  useEffect(() => {
    const editor = new EditorView({
      parent: host.current!,
      doc: value,
      extensions: [
        Prec.highest(keymap.of([{ key: 'Mod-Enter', run: () => { live.current.onRun(); return true; } }])),
        basicSetup, language.current.of(withTables()), EditorView.lineWrapping, placeholder('SELECT * FROM users LIMIT 100'),
        EditorView.contentAttributes.of({ 'aria-label': 'SQL' }),
        EditorView.updateListener.of((u) => { if (u.docChanged) live.current.onChange(u.state.doc.toString()); }),
      ],
    });
    view.current = editor;
    editor.focus();
    return () => editor.destroy();
  }, []);
  useEffect(() => {
    const editor = view.current!;
    if (editor.state.doc.toString() !== value) editor.dispatch({ changes: { from: 0, to: editor.state.doc.length, insert: value } });
  }, [value]);
  useEffect(() => { view.current!.dispatch({ effects: language.current.reconfigure(withTables()) }); }, [tables.join('\n')]);
  return <div ref={host} className="s-editor-box" />;
}

const MAX_ROWS = 500;

function Console({ id, run, sql, onSql, tables, onChanged }: { id: string; run: Run; sql: string; onSql: (sql: string) => void; tables: string[]; onChanged: () => void }) {
  const [state, setState] = useState<{ busy?: boolean; results?: D1Raw[]; error?: Error }>({});
  const [history, setHistory] = useState(() => session.history.get(id) ?? []);
  const execute = async () => {
    const text = sql.trim();
    if (!text || state.busy) return;
    const writes = changesData(text);
    if (writes && !(await ask({ title: 'Run a statement that changes data?', body: <pre className="s-ask">{text}</pre>, action: 'Run statement' }))) return;
    setState((s) => ({ ...s, busy: true }));
    let entry: Ran;
    try {
      const results = await run(text);
      const changed = results.reduce((n, r) => n + (r.meta.changes ?? 0), 0);
      const rows = results.reduce((n, r) => n + r.results.rows.length, 0);
      entry = { sql: text, at: Date.now(), ok: true, result: writes ? `Changed ${num(changed)} ${changed === 1 ? 'row' : 'rows'}` : `${num(rows)} ${rows === 1 ? 'row' : 'rows'}` };
      setState({ results });
    } catch (error) {
      entry = { sql: text, at: Date.now(), ok: false, result: 'Failed' };
      setState({ error: error as Error });
    }
    if (writes) onChanged();
    const next = [entry, ...(session.history.get(id) ?? []).filter((h) => h.sql !== text)].slice(0, 50);
    session.history.set(id, next);
    setHistory(next);
  };
  return (
    <div className="s-panes">
      <Card title={<><h2>History</h2>{history.length > 0 && <span className="count">{num(history.length)}</span>}</>} actions={history.length > 0 && <Button onClick={() => { session.history.delete(id); setHistory([]); }}>Clear</Button>}>
        {history.length ? (
          <div className="s-keys">
            {history.map((h) => (
              <div className="s-key" key={h.sql}>
                <button className="s-past" title={h.sql} onClick={() => onSql(h.sql)}><span className="truncate">{h.sql.replace(/\s+/g, ' ')}</span><span className={h.ok ? 'faint' : 's-bad'}>{h.result}, {ago(h.at)}</span></button>
              </div>
            ))}
          </div>
        ) : <p className="muted s-none"><History size={14} style={{ verticalAlign: -2 }} /> Statements that you run are listed here until you close the app.</p>}
      </Card>
      <div className="stack">
        <Card>
          <form onSubmit={(e) => { e.preventDefault(); void execute(); }}>
            <SqlEditor value={sql} onChange={onSql} onRun={() => void execute()} tables={tables} />
            <div className="s-run"><Button type="submit" kind="primary" busy={state.busy} disabled={!sql.trim()}>{!state.busy && <Play size={13} />} Run</Button><span className="muted small"><kbd>Ctrl Enter</kbd></span><span className="grow" /><span className="muted small">Separate several statements with ;</span></div>
          </form>
        </Card>
        {state.error && <Card pad><div style={{ height: 14 }} /><ErrorBox error={state.error} bare needs={NEEDS} /></Card>}
        {state.results?.map((r, i) => <Results key={i} result={r} />)}
      </div>
    </div>
  );
}

function Results({ result }: { result: D1Raw }) {
  const { columns, rows } = result.results;
  const { meta } = result;
  const lines = () => [columns, ...rows.map((r) => r.map((v) => (v !== null && typeof v === 'object' ? JSON.stringify(v) : v)))];
  const marked = useMemo(() => lines().some((r) => r.some((v) => typeof v === 'string' && !v.startsWith("'") && /^"?'/.test(toCsv([[v]])))), [result]);
  const save = async () => {
    const res = await bridge.saveText(toCsv(lines()), 'result.csv');
    if (res?.ok) toast.ok(`Saved to ${res.path}`);
    else if (res) toast.error(res.error ?? 'Could not save the file');
  };
  return (
    <Card title={<h2>{columns.length ? `${num(rows.length)} ${rows.length === 1 ? 'row' : 'rows'}` : 'Statement finished'}</h2>} actions={rows.length > 0 && <Button onClick={save}><Download size={14} /> Export CSV</Button>}>
      {rows.length > 0 && <Grid columns={columns} rows={rows.slice(0, MAX_ROWS)} />}
      <div className="table-foot">
        <span>{[rows.length > MAX_ROWS && `Showing the first ${MAX_ROWS}. The CSV file has all of them.`, marked && 'In the CSV file, text that looks like a formula starts with an apostrophe.', !!meta.changes && `${num(meta.changes)} changed`].filter(Boolean).join(' ')}</span>
        <span>{num(meta.rows_read)} rows read, {num(meta.rows_written)} written, {num(meta.duration)} ms</span>
      </div>
    </Card>
  );
}

/* ---------- Backups ---------- */

interface ExportStep {
  status?: string;
  success?: boolean;
  error?: string;
  at_bookmark?: string;
  messages?: string[];
  result?: { filename?: string; signed_url?: string };
}

function Backups({ id, path, info, tables }: { id: string; path: string; info?: Detail; tables: string[] }) {
  return (
    <div className="s-two">
      <ExportCard path={path} name={info?.name ?? ''} tables={tables} />
      <TimeTravel id={id} path={path} info={info} />
    </div>
  );
}

function ExportCard({ path, name, tables }: { path: string; name: string; tables: string[] }) {
  const [what, setWhat] = useState('all');
  const [only, setOnly] = useState<string[]>([]);
  const [progress, setProgress] = useState<string | null>(null);
  const [file, setFile] = useState<{ name: string; url: string } | null>(null);
  // Cloudflare cancels an export that nobody asks about any more, so leaving the page ends it.
  const here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);

  const start = async () => {
    if (!(await ask({ title: `Export ${name}?`, body: 'The database does not answer queries while Cloudflare writes the export. This takes longer the larger it is.', action: 'Export', safe: true }))) return;
    setFile(null);
    setProgress('Starting');
    const dump_options = { ...(what === 'schema' ? { no_data: true } : what === 'data' ? { no_schema: true } : {}), ...(only.length ? { tables: only } : {}) };
    try {
      let current_bookmark: string | undefined;
      while (here.current) {
        const step = (await call<ExportStep>({ method: 'POST', path: `${path}/export`, body: { output_format: 'polling', dump_options, ...(current_bookmark ? { current_bookmark } : {}) } })).result!;
        if (step.status === 'error' || step.success === false) throw new Error(step.error ?? 'Cloudflare could not export this database.');
        if (step.status === 'complete') {
          const done = { name: step.result?.filename ?? `${name}.sql`, url: step.result!.signed_url! };
          setFile(done);
          await bridge.openExternal(done.url);
          toast.ok(`Your browser downloads ${done.name}`);
          break;
        }
        current_bookmark = step.at_bookmark;
        if (step.messages?.length) setProgress(step.messages.at(-1)!);
        await new Promise((r) => setTimeout(r, 1000));
      }
    } catch (e) {
      toast.error(explain(e, NEEDS));
    }
    setProgress(null);
  };
  return (
    <Card title="Export as SQL" pad>
      <div className="stack">
        <p className="muted">Cloudflare writes the database to a file, and your browser downloads it. The database is unavailable meanwhile.</p>
        <Field label="Contents"><select value={what} disabled={progress !== null} onChange={(e) => setWhat(e.target.value)}><option value="all">Tables and their rows</option><option value="schema">Only the structure</option><option value="data">Only the rows</option></select></Field>
        {tables.length > 1 && (
          <div className="field" role="group" aria-label="Tables">
            <span>Tables</span>
            <div className="checks">{tables.map((t) => <label key={t}><input type="checkbox" checked={only.includes(t)} disabled={progress !== null} onChange={() => setOnly(only.includes(t) ? only.filter((x) => x !== t) : [...only, t])} /> <span className="mono truncate">{t}</span></label>)}</div>
            <span className="hint">{only.length ? `Exports ${num(only.length)} of ${num(tables.length)} tables.` : 'Exports every table unless you select some.'}</span>
          </div>
        )}
        <div className="row wrap">
          <Button kind="primary" busy={progress !== null} onClick={start}>{progress === null && <Download size={14} />} Export</Button>
          {progress !== null && <span className="muted small break" role="status">{progress}</span>}
          {file && <><Button onClick={() => bridge.openExternal(file.url)}>Download again</Button><span className="muted small">The link works for one hour.</span></>}
        </div>
      </div>
    </Card>
  );
}

function TimeTravel({ id, path, info }: { id: string; path: string; info?: Detail }) {
  const key = ['d1-bookmark', id];
  const now = useApi(key, async () => (await get<{ bookmark?: string }>(`${path}/time_travel/bookmark`)).bookmark ?? '');
  const [by, setBy] = useState<'time' | 'bookmark'>('time');
  const [time, setTime] = useState('');
  const [bookmark, setBookmark] = useState('');
  const [undo, setUndo] = useState(() => session.undo.get(id));
  const [finding, setFinding] = useState(false);
  const name = info?.name ?? '';
  const restore = useAction(async (to: string) => {
    const { result } = await call<{ previous_bookmark?: string }>({ method: 'POST', path: `${path}/time_travel/restore`, query: { bookmark: to } });
    if (result?.previous_bookmark) session.undo.set(id, result.previous_bookmark);
    setUndo(result?.previous_bookmark);
  }, { success: 'Database restored', refresh: [key, ['d1-tables', id], ['d1-rows', id], ['d1-shape', id], ['d1-database', id]], needs: NEEDS });
  const at = time ? new Date(time) : null;
  const past = !!at && at.getTime() < Date.now();
  const submit = async () => {
    let target = bookmark.trim();
    if (by === 'time') {
      if (!past) return;
      setFinding(true);
      try {
        target = (await get<{ bookmark: string }>(`${path}/time_travel/bookmark`, { timestamp: at!.toISOString() })).bookmark;
      } catch (e) {
        return toast.error(explain(e, NEEDS));
      } finally {
        setFinding(false);
      }
    }
    if (!target) return;
    const yes = await ask({
      title: `Restore ${name}?`,
      body: <>The database goes back to {by === 'time' ? <b>{dateTime(at!.getTime())}</b> : <>the bookmark <span className="mono">{target}</span></>}. Everything written after that is removed, and queries that are running now are cancelled. Cloudflare returns a bookmark with which you can undo this.</>,
      action: 'Restore database', typeToConfirm: name,
    });
    if (yes) restore.mutate(target);
  };
  if (info && info.version && info.version !== 'production') return <Card title="Time Travel"><p className="muted s-none">This database uses an older storage format that cannot go back in time.</p></Card>;
  return (
    <Card title="Time Travel" pad>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <p className="muted">Take the whole database back to any minute of the last 30 days, or the last 7 days on the Workers Free plan.</p>
        {undo && (
          <div className="note-box s-note"><Undo2 size={15} /><div className="grow break">The database was restored. To undo that, go back to the bookmark <span className="mono">{undo}</span></div><Button busy={restore.isPending} onClick={async () => { if (await ask({ title: 'Undo the restore?', body: 'The database goes back to how it was right before you restored it. Everything written since then is removed.', action: 'Undo restore' })) restore.mutate(undo); }}>Undo restore</Button></div>
        )}
        <Segmented label="Restore to" value={by} onChange={setBy} options={[['time', 'A time'], ['bookmark', 'A bookmark']]} />
        {by === 'time' ? <Field label="Go back to" hint={at && !past ? 'Choose a time in the past.' : 'In the time zone of this computer.'}><input type="datetime-local" value={time} onChange={(e) => setTime(e.target.value)} /></Field>
          : <Field label="Bookmark"><input className="mono" value={bookmark} spellCheck={false} onChange={(e) => setBookmark(e.target.value)} /></Field>}
        <div><Button type="submit" kind="danger" busy={finding || restore.isPending} disabled={!info || (by === 'time' ? !past : !bookmark.trim())}><History size={14} /> Restore database</Button></div>
        <div className="field">
          <span>Bookmark of this moment</span>
          <div className="inset row"><span className="mono break grow">{now.error ? now.error.message : (now.data ?? '\u00a0')}</span>{now.data && <CopyButton text={now.data} label="Copy bookmark" />}</div>
          <span className="hint">Keep it before a risky change, and you can return to exactly this state.</span>
        </div>
      </form>
    </Card>
  );
}

/* ---------- Settings ---------- */

function Settings({ id, path, info, infoKey, region }: { id: string; path: string; info: Detail; infoKey: string[]; region?: string }) {
  const account = useAccount();
  const replicate = useAction((on: boolean) => call({ method: 'PATCH', path, body: { read_replication: { mode: on ? 'auto' : 'disabled' } } }), { success: (on) => (on ? 'Read replicas are on' : 'Read replicas are off'), refresh: [infoKey], needs: NEEDS });
  const remove = useAction(() => call({ method: 'DELETE', path }), {
    success: 'Database deleted', refresh: [['d1', account.id]], needs: NEEDS,
    onDone: () => { session.deleted.push({ id, name: info.name, account: account.id }); leave(['d1', id], 'd1'); },
  });
  return (
    <div className="stack">
      <Card title="Details" pad>
        <dl className="kv-list s-facts">
          <dt>Database ID</dt><dd className="row"><span className="mono">{id}</span><CopyButton text={id} label="Copy database ID" /></dd>
          <dt>Runs in</dt><dd>{region ?? dash}</dd>
          <dt>Size</dt><dd>{bytes(info.file_size)}</dd>
          <dt>Created</dt><dd>{dateTime(info.created_at)}</dd>
        </dl>
      </Card>
      <Card>
        <div className="setting">
          <div className="grow"><h3>Read replicas</h3><p>Cloudflare keeps copies around the world, so that Workers that use sessions read from one nearby. Turning this off can take a few hours.</p></div>
          <Switch label="Read replicas" checked={info.read_replication?.mode === 'auto'} disabled={!info.read_replication || replicate.isPending} onChange={(on) => replicate.mutate(on)} />
        </div>
        <div className="setting">
          <div className="grow"><h3>Delete this database</h3><p>All tables and rows are deleted. Cloudflare can bring it back for 7 days.</p></div>
          <Button kind="danger" busy={remove.isPending} onClick={async () => {
            if (await ask({ title: `Delete ${info.name}?`, body: 'All tables and rows are deleted, and Workers that use the database stop working. You can bring it back for 7 days from the list of databases while this app stays open, or later through the Cloudflare API with its ID.', action: 'Delete database', typeToConfirm: info.name })) remove.mutate();
          }}><Trash2 size={14} /> Delete database</Button>
        </div>
      </Card>
    </div>
  );
}
