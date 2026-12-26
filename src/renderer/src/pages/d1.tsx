import { useQueryClient } from '@tanstack/react-query';
import { Database as DatabaseIcon, Download, Eye, History, MapPin, Play, Plus, Table2, Trash2, Undo2 } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { useAccount } from '../lib/account';
import { bridge, call, explain, get, getAll, useAction, useApi } from '../lib/api';
import { FREE, today } from '../lib/data-metrics';
import { ago, bytes, dash, dateTime, num } from '../lib/format';
import { leave } from '../lib/leave';
import { usePins } from '../lib/pins';
import { toCsv } from '../lib/resource';
import { go, useRoute } from '../lib/route';
import { changesData, LIST_TABLES, quoteIdent } from '../lib/sql';
import { JURISDICTIONS, locationName } from '../lib/storage';
import type { D1Database, D1Raw } from '../lib/types';
import { useWantedRow } from '../lib/wanted';
import { DateInput } from '../ui/date-input';
import { RangePicker, useRange } from '../ui/figures';
import { ask, Async, Button, Card, CopyButton, Dialog, Empty, ErrorBox, Field, IconButton, Page, SearchBox, Segmented, Switch, Tabs } from '../ui/kit';
import { RowPin } from '../ui/pin';
import { Grid, SqlEditor } from '../ui/sql';
import { toast } from '../ui/toast';
import { ExportCard, ImportCard } from './d1-files';
import { D1Metrics } from './d1-metrics';
import { DropTable, NewTable, Rows, useShape, type Run, type Tables as Shared } from './d1-rows';
import { hideMoves, MoveCard, useMoves } from './moves';
import { guaranteed, PlaceOptions } from './r2';
import { Allowance, size } from './stores';
import './storage.css';

interface Detail extends D1Database {
  jurisdiction?: string | null;
  running_in_region?: string | null;
  read_replication?: { mode: string } | null;
}
type Tab = 'tables' | 'console' | 'metrics' | 'backups' | 'settings';
const TABS: [Tab, string][] = [['tables', 'Tables'], ['console', 'SQL console'], ['metrics', 'Metrics'], ['backups', 'Backups'], ['settings', 'Settings']];
const NEEDS = 'D1';
/** The list that a pin can point into. */
const TABLES = 'd1-tables';

/** Kept in memory until the app closes, and nowhere else: statements can contain personal data. */
interface Ran { sql: string; at: number; ok: boolean; result: string }
const session = { sql: new Map<string, string>(), history: new Map<string, Ran[]>(), undo: new Map<string, string>(), deleted: [] as { id: string; name: string; account: string }[] };

export function D1({ databaseId }: { databaseId?: string }) {
  return databaseId ? <Database id={databaseId} /> : <List />;
}

interface Used { database_id: string; queries: number; rows_read: number; rows_written: number }
/** Cloudflare names no more databases than this, the ones with the most rows read. */
const MOST_USED = 1000;
/** What every database did. Deleted ones count too, because they count for the limits. */
function useUsage() {
  const account = useAccount();
  return useApi(['d1-usage', account.id], async () => {
    const since = (time: string) => get<Used[]>(`/accounts/${account.id}/d1/insights/databases`, { order_by: 'rows_read', since: time, until: new Date().toISOString(), limit: MOST_USED });
    const [month, day] = await Promise.all([since(new Date(Date.now() - 30 * 86_400_000).toISOString()), since(`${today()}T00:00:00Z`)]);
    const all = (part: 'rows_read' | 'rows_written') => (day ?? []).reduce((n, d) => n + d[part], 0);
    return { of: new Map((month ?? []).map((d) => [d.database_id, d])), cut: (month?.length ?? 0) >= MOST_USED, cutToday: (day?.length ?? 0) >= MOST_USED, read: all('rows_read'), written: all('rows_written') };
  });
}

function List() {
  const account = useAccount();
  const pins = usePins(account.id);
  const path = `/accounts/${account.id}/d1/database`;
  const usage = useUsage();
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
      {!!query.data?.length && !usage.error && (
        <div className="tiles">
          <Allowance label="Rows read today" value={usage.data?.read} free={FREE.d1.rowsRead} per="a day" />
          <Allowance label="Rows written today" value={usage.data?.written} free={FREE.d1.rowsWritten} per="a day" />
          <Allowance label="Storage of all databases" value={query.data.reduce((n, d) => n + (d.file_size ?? 0), 0)} free={FREE.d1.storage} format={size} />
        </div>
      )}
      <Card title={<><h2>Databases</h2>{!!query.data?.length && <span className="count">{num(query.data.length)}</span>}</>} actions={((query.data?.length ?? 0) > 8 || text) && <SearchBox value={text} onChange={setText} placeholder="Filter databases" />}>
        <Async query={query} rows={5} needs={NEEDS}>
          {(list) => !list.length ? <Empty title="No databases yet" action={add}>D1 is a SQLite database that Workers can query.</Empty> : !shown.length ? <Empty title={`No database is named like “${text}”`} /> : (
            <>
              <div className="table-wrap"><table>
                <thead><tr><th>Name</th><th className="num">Size</th><th className="num">Queries</th><th className="num">Rows read</th><th className="num">Rows written</th><th>Guaranteed place</th><th>Created</th><th><span className="sr">Actions</span></th></tr></thead>
                <tbody>{shown.map((d) => {
                  // A database that Cloudflare leaves out did nothing, unless there are too many for one answer.
                  const used = usage.data && (usage.data.of.get(d.uuid) ?? (usage.data.cut ? undefined : { queries: 0, rows_read: 0, rows_written: 0 }));
                  return (
                    <tr key={d.uuid}>
                      <td><div className="cell"><button className="link" onClick={() => go('d1', d.uuid)}>{d.name}</button><div className="st-id small faint mono"><span className="truncate">{d.uuid}</span><CopyButton text={d.uuid} label="Copy ID" /></div></div></td>
                      <td className="num">{bytes(d.file_size)}</td>
                      <td className="num">{num(used?.queries)}</td>
                      <td className="num">{num(used?.rows_read)}</td>
                      <td className="num">{num(used?.rows_written)}</td>
                      <td className="muted">{d.jurisdiction ? (JURISDICTIONS[d.jurisdiction] ?? d.jurisdiction) : 'None'}</td>
                      <td className="muted" title={dateTime(d.created_at)}>{ago(d.created_at)}</td>
                      <td className="end"><RowPin pin={{ name: d.name, to: ['d1', d.uuid] }} pins={pins} /></td>
                    </tr>
                  );
                })}</tbody>
              </table></div>
              <div className="table-foot"><span className="break">{usage.error ? `The usage is not available: ${usage.error.message}` : `Queries and rows of the last 30 days. A day starts at midnight in UTC.${usage.data?.cut ? ` Cloudflare counts only the ${num(MOST_USED)} databases with the most rows read, so others are missing here${usage.data.cutToday ? ' and in the totals above' : ''}.` : ''}`}</span></div>
            </>
          )}
        </Async>
      </Card>
      {form && (
        <Dialog title="Create database" stay={create.isPending} onClose={() => { if (!create.isPending) setForm(null); }} onSubmit={() => create.mutate()} footer={<><Button disabled={create.isPending} onClick={() => setForm(null)}>Cancel</Button><Button type="submit" kind="primary" busy={create.isPending} disabled={!/^[a-zA-Z0-9][\w-]*$/.test(form.name.trim())}>Create database</Button></>}>
          <Field label="Name" hint="Letters, numbers, hyphens and underscores."><input className="mono" value={form.name} spellCheck={false} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
          <Field label="Location" hint={guaranteed(form.place) ? 'The database is guaranteed to run and store its data there. It cannot be changed later.' : 'Cloudflare picks a place near you unless you choose a region. It cannot be changed later.'}><select value={form.place} onChange={(e) => setForm({ ...form, place: e.target.value })}><PlaceOptions jurisdictions={['eu', 'us', 'fedramp']} /></select></Field>
        </Dialog>
      )}
    </Page>
  );
}

/* ---------- One database ---------- */

function Database({ id }: { id: string }) {
  const account = useAccount();
  const path = `/accounts/${account.id}/d1/database/${id}`;
  const [, , at] = useRoute();
  const tab = TABS.find(([t]) => t === at)?.[0] ?? 'tables';
  const [range, setRange] = useRange('d1');
  const infoKey = ['d1-database', id];
  const info = useApi(infoKey, () => get<Detail>(path));
  const run: Run = (sql, params) => call<D1Raw[]>({ method: 'POST', path: `${path}/raw`, body: { sql, ...(params?.length && { params }) } }).then((r) => r.result ?? []);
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
  const moves = useMoves(id);
  const restoring = useRestore(id, path, () => hideMoves(moves.map((m) => m.id)));
  const undoImport = async (to: string) => {
    if (await ask({ title: 'Undo the import?', body: 'The database goes back to how it was right before the import. Everything written since then is removed, also by your Workers. Cloudflare returns a bookmark with which you can undo this.', action: 'Undo import', typeToConfirm: info.data?.name })) restoring.restore.mutate({ to, from: 'import' });
  };
  const region = info.data && (JURISDICTIONS[info.data.jurisdiction ?? ''] ?? locationName(info.data.running_in_region));
  return (
    <Page
      title={info.data?.name ?? '\u00a0'}
      back={{ label: 'D1 databases', onClick: () => go('d1') }}
      actions={tab === 'metrics' && <RangePicker value={range} onChange={setRange} />}
      part={TABS.find(([id]) => id === at)?.[1]}
      sub={info.data && (
        <div className="row wrap">
          <span className="stat-pill"><DatabaseIcon size={13} /> Size <b>{bytes(info.data.file_size)}</b></span>
          {tables.data && <span className="stat-pill"><Table2 size={13} /> Tables <b>{num(tables.data.filter((t) => t.type === 'table').length)}</b></span>}
          {region && <span className="stat-pill"><MapPin size={13} /> <b>{region}</b></span>}
        </div>
      )}
    >
      <Tabs value={tab} onChange={show} tabs={TABS} />
      <MoveCard list={moves} needs={NEEDS} onUndo={undoImport} undoing={restoring.restore.isPending} />
      {tab === 'console' ? <Console id={id} run={run} sql={sql} onSql={edit} tables={tables.data?.map((t) => t.name) ?? []} onChanged={changed} />
        : tab === 'metrics' ? <D1Metrics id={id} size={info.data?.file_size} range={range} onQuery={query} />
        : tab === 'backups' ? <Backups id={id} path={path} info={info.data} tables={tables.data?.filter((t) => t.type === 'table').map((t) => t.name) ?? []} restoring={restoring} />
        : tab === 'settings' ? <Async query={info} bare needs={NEEDS}>{(d) => <Settings id={id} path={path} info={d} infoKey={infoKey} region={region || undefined} />}</Async>
        : <Tables id={id} run={run} query={tables} travels={travels(info.data)} onQuery={query} onChanged={changed} />}
    </Page>
  );
}

/* ---------- Tables ---------- */

function Tables({ id, run, query, travels, onQuery, onChanged }: { id: string; run: Run; query: ReturnType<typeof useApi<{ name: string; type: string }[]>>; travels: boolean; onQuery: (sql: string) => void; onChanged: () => void }) {
  const [text, setText] = useState('');
  const [picked, setPicked] = useState<string | null>(null);
  const [view, setView] = useState<'rows' | 'structure'>('rows');
  const [creating, setCreating] = useState(false);
  const list = query.data ?? [];
  const shown = list.filter((t) => t.name.toLowerCase().includes(text.trim().toLowerCase()));
  const table = list.find((t) => t.name === picked) ?? list[0];
  const pins = usePins(useAccount().id);
  useWantedRow(TABLES, { rows: query.data, loading: query.isFetching, idOf: (t) => t.name, noun: 'table' }, (t) => { setText(''); setPicked(t.name); });
  const shared: Shared = { id, run, travels, onChanged, names: list.filter((t) => t.type === 'table').map((t) => t.name) };
  const create = creating && <NewTable tables={shared} taken={list.map((t) => t.name)} onClose={() => setCreating(false)} onCreated={(name) => { setCreating(false); setText(''); setView('rows'); setPicked(name); }} />;
  if (query.data && !list.length) return <Card><Empty title="No tables yet" action={<Button kind="primary" onClick={() => setCreating(true)}><Plus size={15} /> Create table</Button>}>You can also create tables in the SQL console, or with a Wrangler migration.</Empty>{create}</Card>;
  return (
    <div className="s-panes">
      <Card title={list.length > 8 || text ? <SearchBox value={text} onChange={setText} placeholder="Filter tables" /> : <><h2>{list.some((t) => t.type === 'view') ? 'Tables and views' : 'Tables'}</h2>{list.length > 0 && <span className="count">{num(list.length)}</span>}</>} actions={query.data && <IconButton label="Create table" title="Create table" onClick={() => setCreating(true)}><Plus size={16} /></IconButton>}>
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
              <RowPin pin={{ name: table.name, to: ['d1', id], note: 'Table', row: { list: TABLES, id: table.name } }} pins={pins} />
              <Segmented label="Show" value={view} onChange={setView} options={[['rows', 'Rows'], ['structure', 'Structure']]} />
              <Button onClick={() => onQuery(`SELECT * FROM ${quoteIdent(table.name)} LIMIT 100`)}><Play size={13} /> Query</Button>
            </>
          }
        >
          {view === 'rows' ? <Rows key={table.name} table={table.name} {...shared} /> : <Structure key={table.name} table={table.name} onGone={() => { setPicked(null); setView('rows'); }} {...shared} />}
        </Card>
      )}
      {create}
    </div>
  );
}

function Structure({ table, onGone, ...shared }: Shared & { table: string; onGone: () => void }) {
  const query = useShape(shared.id, shared.run, table);
  return (
    <Async query={query} rows={8} needs={NEEDS}>
      {(shape) => { const { columns, indexes, references, sql } = shape; return (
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
          <DropTable table={table} shape={shape} onGone={onGone} {...shared} />
        </div>
      ); }}
    </Async>
  );
}

/* ---------- Console ---------- */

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
        <span>{num(meta.rows_read)} {meta.rows_read === 1 ? 'row' : 'rows'} read, {num(meta.rows_written)} written, {num(meta.duration)} ms</span>
      </div>
    </Card>
  );
}

/* ---------- Backups ---------- */

/** Takes a database back to a bookmark, and keeps the one from before for as long as the app is open. */
function useRestore(id: string, path: string, onDone: () => void) {
  const [undo, setUndo] = useState(() => session.undo.get(id));
  const restore = useAction(async ({ to }: { to: string; from?: 'import' }) => {
    const { result } = await call<{ previous_bookmark?: string }>({ method: 'POST', path: `${path}/time_travel/restore`, query: { bookmark: to } });
    if (result?.previous_bookmark) session.undo.set(id, result.previous_bookmark);
    setUndo(result?.previous_bookmark);
  }, { success: ({ from }) => (from ? 'Import undone' : 'Database restored'), refresh: [['d1-bookmark', id], ['d1-tables', id], ['d1-rows', id], ['d1-shape', id], ['d1-virtual', id], ['d1-database', id]], needs: NEEDS, onDone: ({ from }) => { if (from) onDone(); } });
  return { undo, restore };
}
type Restoring = ReturnType<typeof useRestore>;

const travels = (info?: Detail) => !info?.version || info.version === 'production';

function Backups({ id, path, info, tables, restoring }: { id: string; path: string; info?: Detail; tables: string[]; restoring: Restoring }) {
  const place = { id, path, name: info?.name ?? '', tables };
  return (
    <div className="s-two">
      <div className="stack">
        <ExportCard {...place} />
        <ImportCard {...place} travels={travels(info)} />
      </div>
      <TimeTravel id={id} path={path} info={info} restoring={restoring} />
    </div>
  );
}

function TimeTravel({ id, path, info, restoring: { undo, restore } }: { id: string; path: string; info?: Detail; restoring: Restoring }) {
  const key = ['d1-bookmark', id];
  const now = useApi(key, async () => (await get<{ bookmark?: string }>(`${path}/time_travel/bookmark`)).bookmark ?? '');
  const [by, setBy] = useState<'time' | 'bookmark'>('time');
  const [time, setTime] = useState('');
  const [bookmark, setBookmark] = useState('');
  const [finding, setFinding] = useState(false);
  const name = info?.name ?? '';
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
    if (yes) restore.mutate({ to: target });
  };
  if (!travels(info)) return <Card title="Time Travel"><p className="muted s-none">This database uses an older storage format that cannot go back in time.</p></Card>;
  return (
    <Card title="Time Travel" pad>
      <form className="stack" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <p className="muted">Take the whole database back to any minute of the last 30 days, or the last 7 days on the Workers Free plan.</p>
        {undo && (
          <div className="note-box s-note"><Undo2 size={15} /><div className="grow break">The database was restored. To undo that, go back to the bookmark <span className="mono">{undo}</span></div><Button busy={restore.isPending} onClick={async () => { if (await ask({ title: 'Undo the restore?', body: 'The database goes back to how it was right before you restored it. Everything written since then is removed.', action: 'Undo restore' })) restore.mutate({ to: undo }); }}>Undo restore</Button></div>
        )}
        <Segmented label="Restore to" value={by} onChange={setBy} options={[['time', 'A time'], ['bookmark', 'A bookmark']]} />
        {by === 'time' ? <Field label="Go back to" hint={at && !past ? 'Choose a time in the past.' : 'In the time zone of this computer.'}><DateInput type="datetime-local" value={time} onChange={(e) => setTime(e.target.value)} /></Field>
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
