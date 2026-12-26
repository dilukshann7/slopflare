import { ArrowDown, ArrowUp, Eye, Info, Pencil, Plus, Trash2, WrapText, X } from 'lucide-react';
import { useRef, useState } from 'react';
import { copy, useAction, useApi } from '../lib/api';
import { useOpened } from '../lib/careful';
import { columnsOf, COLUMN_TYPES, countOf, createTable, CUT, deleteRow, dropTable, fitting, insertRow, isReachable, keyOf, linkEffects, linksOf, mustBeOne, NEW_COLUMN, oneRow, pageOfRows, readLinks, readRows, shown, sqliteProblem, storedAs, tableProblem, toJson, updateRow, valueProblem, type Cell, type Column, type Draft, type Key, type NewColumn, type Row, type Sort, type Statement } from '../lib/d1-rows';
import type { Filter, FilterField } from '../lib/filters';
import { bytes, num } from '../lib/format';
import { describeTable, readShape, type TableShape } from '../lib/sql';
import { asShown, keepLineEnds } from '../lib/storage';
import type { D1Raw } from '../lib/types';
import { Filters } from '../ui/filters';
import { ask, Async, Button, Dialog, Empty, Field, FormError, IconButton } from '../ui/kit';
import { toast } from '../ui/toast';
import { Code } from './moving-parts';
import './stores.css';

export type Run = (sql: string, params?: string[]) => Promise<D1Raw[]>;
/** What the parts of the tab Tables share. */
export interface Tables {
  id: string;
  run: Run;
  /** Names of all tables, without views. */
  names: string[];
  /** The database can go back in time. */
  travels: boolean;
  onChanged: () => void;
}
const NEEDS = 'D1', PAGE = 50;

/** Statements that change rows go through here, so that SQLite's refusals are put into words. */
async function send(run: Run, { sql, params }: Statement) {
  try {
    return (await run(sql, params))[0].results.rows.length;
  } catch (e) {
    const text = sqliteProblem((e as Error).message);
    throw text === (e as Error).message ? e : new Error(text);
  }
}
const way = (travels: boolean) => (travels ? 'To undo it, take the whole database back with Time Travel, in the tab Backups.' : 'It cannot be undone, because this database cannot go back in time.');

/** What else a deletion does. Null if Cloudflare did not answer, because the warning must not stand in the way. */
async function effectsOf({ run, names }: Tables, table: string, triggers: string[]): Promise<string[]> {
  const others = names.filter((n) => n !== table);
  const links = await run(linksOf(names)).then((answers) => linkEffects(readLinks(answers, names, table)), () => (others.length ? ['Other tables may point to it. This could not be checked.'] : []));
  return [...links, ...(triggers.length ? [`These triggers run: ${triggers.join(', ')}.`] : [])];
}

export const useShape = (id: string, run: Run, table: string) => useApi(['d1-shape', id, table], async () => readShape(await run(describeTable(table))));

/* ---------- The rows of a table ---------- */

const isNumber = (c: Column) => /INT|REAL|FLOA|DOUB|DEC|NUM/i.test(c.type);
const OPS: FilterField['ops'] = ['is', 'not', 'has', 'without', 'over', 'under'];

function Value({ cell: { kind, text, cut } }: { cell: Cell }) {
  if (kind === 'null') return <span className="faint">NULL</span>;
  if (kind === 'blob') return <span className="faint">Binary, {bytes(Number(text))}</span>;
  return text ? <>{text}{cut && '…'}</> : <span className="faint">Empty text</span>;
}

export function Rows({ table, ...tables }: Tables & { table: string }) {
  const { id, run, onChanged } = tables;
  const shape = useShape(id, run, table);
  return <Async query={shape} rows={8} needs={NEEDS}>{(s) => <Loaded key={table} tables={{ ...tables, id, run, onChanged }} table={table} shape={s} />}</Async>;
}

function Loaded({ tables, table, shape }: { tables: Tables; table: string; shape: TableShape }) {
  const { id, run } = tables;
  const found = keyOf(shape), key = typeof found === 'string' ? undefined : found, why = typeof found === 'string' ? found : undefined;
  const every = columnsOf(shape), columns = fitting(every, key);
  const [page, setPage] = useState(0), [order, setOrder] = useState<Sort>(), [asked, setFilters] = useState<Filter[]>([]);
  // A column can be gone since somebody chose it.
  const has = (name: string) => columns.some((c) => c.name === name), sort = order && has(order.column) ? order : undefined, filters = asked.filter((f) => has(f.field));
  /** The filters that the rows were counted for, and when. */
  const [counted, setCounted] = useState<{ which: string; at: number }>();
  const [open, setOpen] = useState<{ row: Row; columns: Column[] } | 'new' | null>(null);
  // Rows belong to the columns that were asked for, also while the rows of new columns are on their way.
  const query = useApi(['d1-rows', id, table, columns.map((c) => c.name), page, sort, filters], async () => {
    const s = pageOfRows(table, columns, key, { filters, sort, page, size: PAGE });
    const [answer] = await run(s.sql, s.params);
    return { columns, rows: readRows(answer, key, CUT), read: answer.meta.rows_read, page };
  }, { keep: true });
  const which = JSON.stringify(filters);
  const counts = counted?.which === which;
  const count = useApi(['d1-count', id, table, which, counted?.at], async () => {
    const s = countOf(table, columns, filters);
    return Number((await run(s.sql, s.params))[0].results.rows[0][0]);
  }, { enabled: counts });
  const total = counts ? count.data : undefined;
  const changed = () => { setOpen(null); setCounted(undefined); tables.onChanged(); };
  const sortBy = (column: string) => { setPage(0); setOrder(sort?.column !== column ? { column, down: false } : sort.down ? undefined : { column, down: true }); };
  const fields = columns.map((c): FilterField => ({ id: c.name, label: c.name, ops: OPS, hint: 'Write NULL to find rows without a value.' }));
  return (
    <>
      <div className="st-tools">
        <Filters fields={fields} value={filters} onChange={(next) => { setFilters(next); setPage(0); }} />
        {key && <Button onClick={() => setOpen('new')}><Plus size={14} /> Add row</Button>}
      </div>
      {why && <p className="muted small st-line">{why}</p>}
      {columns.length < every.length && <p className="muted small st-line">D1 answers with at most 100 columns, so {every.length - columns.length === 1 ? 'the last one is' : `the last ${every.length - columns.length} are`} not shown.</p>}
      <Async query={query} rows={8} needs={NEEDS}>
        {({ columns: cols, rows, read, page: at }) => (
          <>
            {rows.length ? (
              <div className="table-wrap s-grid st-rows"><table>
                <thead><tr>
                  {cols.map((c) => {
                    const on = sort?.column === c.name;
                    return <th key={c.name} className={isNumber(c) ? 'num' : ''} aria-sort={on ? (sort.down ? 'descending' : 'ascending') : 'none'}><button type="button" title={`Sort by ${c.name}`} onClick={() => sortBy(c.name)}>{c.name}{on && (sort.down ? <ArrowDown size={12} /> : <ArrowUp size={12} />)}</button></th>;
                  })}
                  <th><span className="sr">Actions</span></th>
                </tr></thead>
                <tbody>{rows.slice(0, PAGE).map((r, i) => (
                  <tr key={i} onClick={() => { if (!getSelection()?.toString()) setOpen({ row: r, columns: cols }); }}>
                    {r.cells.map((c, n) => <td key={n} className={`mono ${isNumber(cols[n]) ? 'num' : ''}`}><div className="cell"><Value cell={c} /></div></td>)}
                    <td className="end"><IconButton label={`${key ? 'Edit' : 'Show'} row ${at * PAGE + i + 1}`} onClick={(e) => { e.stopPropagation(); setOpen({ row: r, columns: cols }); }}>{key ? <Pencil size={14} /> : <Eye size={14} />}</IconButton></td>
                  </tr>
                ))}</tbody>
              </table></div>
            ) : <Empty title={at ? 'No more rows' : filters.length ? 'No row matches' : 'This table is empty'} action={filters.length ? <Button onClick={() => setFilters([])}>Clear filters</Button> : undefined} />}
            <div className="table-foot">
              <span>
                {rows.length > 0 && `Rows ${num(at * PAGE + 1)} to ${num(at * PAGE + Math.min(rows.length, PAGE))}${total === undefined ? '' : ` of ${num(total)}`}. `}
                {read !== undefined && <span title="Cloudflare bills and limits rows that it reads, not rows that it returns. An index on the column that you sort or filter by lowers this.">{num(read)} {read === 1 ? 'row' : 'rows'} read. </span>}
                {rows.length > 0 && total === undefined && <button type="button" className="link go" disabled={count.isFetching} title="Cloudflare reads every row to count them" onClick={() => setCounted({ which, at: Date.now() })}>{count.isFetching ? 'Counting' : 'Count all rows'}</button>}
                {counts && count.error && <span className="s-bad"> {count.error.message}</span>}
              </span>
              {(at > 0 || rows.length > PAGE) && <span className="row"><Button disabled={!at} onClick={() => setPage(at - 1)}>Previous</Button><Button disabled={rows.length <= PAGE} onClick={() => setPage(at + 1)}>Next</Button></span>}
            </div>
          </>
        )}
      </Async>
      {open && <RowDialog tables={tables} table={table} shape={shape} columns={open === 'new' ? columns : open.columns} access={key ?? why!} row={open === 'new' ? undefined : open.row} onClose={() => setOpen(null)} onDone={changed} />}
    </>
  );
}

/* ---------- One row ---------- */

/** Shows a row, changes it, or adds one. */
function RowDialog({ tables, table, row, onClose, onDone, ...given }: { tables: Tables; table: string; shape: TableShape; columns: Column[]; /** How to find the row, or why it can only be read. */ access: Key | string; /** Not there for a new row. */ row?: Row; onClose: () => void; onDone: () => void }) {
  // The table can change while the window is open, but what was read and entered belongs to the columns of now.
  const { id, run, travels } = tables, { shape, columns, access } = useOpened({ shape: given.shape, columns: given.columns, access: given.access });
  const key = typeof access === 'string' || (row && !isReachable(row)) ? undefined : access;
  const why = typeof access === 'string' ? access : key ? undefined : 'The key of this row is binary data, so the row can only be read here.';
  const [opened] = useState(() => Date.now());
  // The table may be minutes old and has long texts cut, so the row is read again.
  const fresh = useApi(['d1-row', id, table, opened], async () => {
    const s = oneRow(table, columns, key!, row!.id);
    return readRows((await run(s.sql, s.params))[0], key)[0] ?? null;
  }, { enabled: !!row && !!key });
  // As it was when the window opened. What was entered belongs to that.
  const start = useRef<Row | null | undefined>(undefined);
  if (start.current === undefined && fresh.data !== undefined) start.current = fresh.data;
  const was = key ? start.current : row;
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [attempt, setAttempt] = useState(0), [problem, setProblem] = useState<string | null>(null);

  const own = columns.filter((c) => !c.generated);
  const cellOf = (c: Column) => was?.cells[columns.indexOf(c)];
  const draftOf = (c: Column): Draft => drafts[c.name] ?? { as: row ? 'keep' : 'default' };
  /** Line breaks are stored as they were before. */
  const ready = (c: Column): Draft => { const d = draftOf(c), old = cellOf(c); return d.as === 'text' && old?.kind === 'text' ? { as: 'text', text: keepLineEnds(d.text, old.text) } : d; };
  const changes = own.filter((c) => draftOf(c).as !== 'keep').map((column) => ({ column, draft: ready(column), was: cellOf(column)! }));
  const wrong = () => own.map((c) => valueProblem(c, draftOf(c), cellOf(c))).find(Boolean) ?? null;
  const build = () => (row ? updateRow(table, key!, was!.id, changes) : insertRow(table, changes));

  const save = useAction(async (s: Statement) => mustBeOne(await send(run, s), row ? 'saved' : 'added'), { success: row ? 'Row saved' : 'Row added', needs: NEEDS, inline: true, onDone });
  const remove = useAction(async () => {
    const s = deleteRow(table, key!, was!, columns), effects = await effectsOf(tables, table, shape.triggers);
    if (!(await ask({ title: 'Delete this row?', body: <>{effects.map((e) => <p key={e}>{e}</p>)}<p>{way(travels)}</p><pre className="s-ask st-sql">{shown(s)}</pre></>, action: 'Delete row' }))) return;
    mustBeOne(await send(run, s), 'deleted');
    toast.ok('Row deleted');
    onDone();
  }, { needs: NEEDS, inline: true });
  const busy = save.isPending || remove.isPending;
  const submit = () => {
    if (busy || !key || (row && !was)) return;
    setAttempt(attempt + 1);
    remove.reset();
    save.reset();
    const text = wrong();
    setProblem(text);
    if (text) return;
    if (row && !changes.length) return onClose();
    try {
      save.mutate(build());
    } catch (e) {
      setProblem((e as Error).message);
    }
  };
  let sql = '';
  if (key && (row ? was && changes.length : true) && !wrong()) try { sql = shown(build()); } catch { /* Said when it is sent. */ }

  const body = (
    <>
      {why && <div className="note-box"><Info size={16} /><div>{why}</div></div>}
      {key ? (
        <>
          <div className="st-fields">
            {columns.map((c) => <ColumnField key={c.name} column={c} type={shape.columns.find((x) => x.name === c.name)?.type ?? ''} numbered={!row && c.key && shape.rowid && /^INTEGER$/i.test(c.type) && columns.filter((x) => x.key).length === 1} old={cellOf(c)} draft={draftOf(c)} disabled={busy} onChange={(draft) => setDrafts((d) => ({ ...d, [c.name]: draft }))} />)}
          </div>
          {shape.triggers.length > 0 && <p className="muted small">This table has triggers that run with every change: {shape.triggers.join(', ')}.</p>}
          {sql && <Code label="SQL" text={sql} />}
          <FormError error={problem ?? save.error ?? remove.error} attempt={attempt} />
        </>
      ) : <dl className="kv-list s-row">{columns.map((c, i) => <div key={c.name} style={{ display: 'contents' }}><dt className="mono">{c.name}</dt><dd className="mono"><Value cell={row!.cells[i]} /></dd></div>)}</dl>}
    </>
  );
  return (
    <Dialog
      wide title={!row ? `Add row to ${table}` : key ? 'Edit row' : 'Row'} stay={busy} onClose={() => { if (!busy) onClose(); }} onSubmit={key ? submit : undefined}
      footer={
        <>
          {row && key && <Button kind="danger" className="left" disabled={!was || save.isPending} busy={remove.isPending} onClick={() => remove.mutate()}><Trash2 size={14} /> Delete row</Button>}
          {row && was && <Button className={key ? '' : 'left'} onClick={() => copy(toJson(columns, was.cells), 'Row copied')}>Copy as JSON</Button>}
          {key ? <><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending} disabled={remove.isPending || (!!row && !was)}>{row ? 'Save row' : 'Add row'}</Button></> : <Button kind="primary" onClick={onClose}>Close</Button>}
        </>
      }
    >
      {row && key ? <Async query={fresh} rows={6} bare needs={NEEDS}>{() => (was ? <div className="stack">{body}</div> : <Empty title="This row no longer exists">It was deleted after the table was loaded.</Empty>)}</Async> : body}
    </Dialog>
  );
}

function ColumnField({ column: c, type, numbered, old, draft, disabled, onChange }: { column: Column; type: string; /** SQLite counts up by itself. */ numbered: boolean; old?: Cell; draft: Draft; disabled: boolean; onChange: (draft: Draft) => void }) {
  const before = old && (old.kind === 'text' || old.kind === 'integer' || old.kind === 'real') ? asShown(old.text) : '';
  const text = draft.as === 'text' ? draft.text : draft.as === 'keep' ? before : '';
  const [long, setLong] = useState(before.includes('\n') || before.length > 90);
  const binary = draft.as === 'keep' && old?.kind === 'blob';
  const state = draft.as === 'keep' && old?.kind === 'null' ? 'null' : draft.as === 'keep' && !binary ? 'text' : draft.as;
  const write = (value: string) => onChange(old && old.kind !== 'null' && old.kind !== 'blob' && value === before ? { as: 'keep' } : { as: 'text', text: value });
  const pick = (next: string) => {
    if (next === 'null') onChange(old?.kind === 'null' ? { as: 'keep' } : { as: 'null' });
    else if (next === 'text') write(text || before);
    else onChange({ as: next as 'keep' | 'default' });
  };
  const name = <div className="st-name"><b className="mono" title={c.name}>{c.name}</b><span className="small faint">{[type || 'Any type', c.key && 'key'].filter(Boolean).join(', ')}</span></div>;
  if (c.generated) return <>{name}<div className="mono st-fixed">{old ? <Value cell={old} /> : <span className="faint">Worked out by the database</span>}</div><span /></>;
  const nothing = { default: numbered ? 'The next number' : c.fallback !== null ? `Default: ${c.fallback}` : c.required ? 'Needs a value' : 'NULL', null: 'NULL', keep: `Binary, ${bytes(Number(old?.text))}`, text: 'Empty text' }[state];
  const note = draft.as === 'text' ? storedAs(c, text) : null;
  const props = { className: 'mono', value: text, placeholder: nothing, spellCheck: false, disabled, 'aria-label': `Value of ${c.name}` };
  return (
    <>
      {name}
      <div className="st-value">
        {long ? <textarea {...props} rows={3} onChange={(e) => write(e.target.value)} /> : <input {...props} onChange={(e) => write(e.target.value)} />}
        {!long && !isNumber(c) && <IconButton label={`Write several lines in ${c.name}`} title="Write several lines" disabled={disabled} onClick={() => setLong(true)}><WrapText size={14} /></IconButton>}
        {note && <span className="hint small muted">Stored as {note}</span>}
      </div>
      <select aria-label={`What to save in ${c.name}`} value={state} disabled={disabled} onChange={(e) => pick(e.target.value)}>
        {!old && <option value="default">{numbered ? 'Automatic' : c.fallback !== null ? 'Default' : c.required ? 'Not set' : 'NULL'}</option>}
        {old?.kind === 'blob' && <option value="keep">Unchanged</option>}
        <option value="text">Value</option>
        {(!c.required || old?.kind === 'null') && (old || c.fallback !== null) && <option value="null">NULL</option>}
      </select>
    </>
  );
}

/* ---------- Tables ---------- */

export function NewTable({ tables: { run, names, onChanged }, taken, onClose, onCreated }: { tables: Tables; /** Names of tables and views. */ taken: string[]; onClose: () => void; onCreated: (name: string) => void }) {
  const [name, setName] = useState('');
  const [columns, setColumns] = useState<NewColumn[]>([{ ...NEW_COLUMN, name: 'id', type: 'INTEGER', key: true }, { ...NEW_COLUMN }]);
  const [attempt, setAttempt] = useState(0), [problem, setProblem] = useState<string | null>(null);
  const set = (at: number, change: Partial<NewColumn>) => setColumns((list) => list.map((c, i) => (i === at ? { ...c, ...change } : change.key ? { ...c, key: false } : c)));
  const wrong = tableProblem(name, columns, [...names, ...taken]);
  const create = useAction((sql: string) => send(run, { sql, params: [] }), { success: 'Table created', needs: NEEDS, inline: true, onDone: () => { onChanged(); onCreated(name.trim()); } });
  const submit = () => {
    if (create.isPending) return;
    setAttempt(attempt + 1);
    setProblem(wrong);
    if (!wrong) create.mutate(createTable(name, columns));
  };
  return (
    <Dialog wide title="Create table" stay={create.isPending} onClose={() => { if (!create.isPending) onClose(); }} onSubmit={submit} footer={<><Button disabled={create.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={create.isPending}>Create table</Button></>}>
      <Field label="Name"><input className="mono" value={name} placeholder="customers" spellCheck={false} onChange={(e) => setName(e.target.value)} /></Field>
      <div className="st-columns" role="group" aria-label="Columns">
        <div className="st-column small muted" aria-hidden><span>Column</span><span>Type</span><span>Default</span><span>Key</span><span>Needed</span><span>Unique</span><span /></div>
        {columns.map((c, i) => {
          const which = c.name.trim() || `column ${i + 1}`;
          return (
            <div key={i} className="st-column">
              <input className="mono" aria-label={`Name of column ${i + 1}`} value={c.name} placeholder="email" spellCheck={false} onChange={(e) => set(i, { name: e.target.value })} />
              <select aria-label={`Type of ${which}`} value={c.type} onChange={(e) => set(i, { type: e.target.value })}>{COLUMN_TYPES.map(([type, label]) => <option key={type} value={type}>{label}</option>)}</select>
              <input className="mono" aria-label={`Default of ${which}`} value={c.fallback} placeholder={c.key && c.type === 'INTEGER' ? 'The next number' : 'None'} disabled={c.type === 'BLOB' || (c.key && c.type === 'INTEGER')} spellCheck={false} onChange={(e) => set(i, { fallback: e.target.value })} />
              <input type="checkbox" aria-label={`${which} is the key`} checked={c.key} onChange={(e) => set(i, { key: e.target.checked, ...(e.target.checked && { fallback: '' }) })} />
              <input type="checkbox" aria-label={`${which} always needs a value`} checked={c.required || c.key} disabled={c.key} onChange={(e) => set(i, { required: e.target.checked })} />
              <input type="checkbox" aria-label={`No two rows have the same ${which}`} checked={c.unique || c.key} disabled={c.key} onChange={(e) => set(i, { unique: e.target.checked })} />
              <IconButton label={`Take out ${which}`} disabled={columns.length === 1} onClick={() => setColumns(columns.filter((_, n) => n !== i))}><X size={14} /></IconButton>
            </div>
          );
        })}
        <div><Button onClick={() => setColumns([...columns, { ...NEW_COLUMN }])}><Plus size={14} /> Add column</Button></div>
      </div>
      <p className="muted small">The key tells rows apart. SQLite numbers rows by itself if the key is a whole number. SQLite has no type for dates: use text, and CURRENT_TIMESTAMP as the default for the time at which a row is added.</p>
      {!wrong && <Code label="SQL" text={createTable(name, columns)} />}
      <FormError error={problem ?? create.error} attempt={attempt} />
    </Dialog>
  );
}

/** The last line of the structure of a table. */
export function DropTable({ table, shape, onGone, ...tables }: Tables & { table: string; shape: TableShape; onGone: () => void }) {
  const view = shape.kind === 'view', noun = view ? 'view' : 'table', sql = dropTable(table, view);
  const drop = useAction(async () => {
    const effects = view ? [] : await effectsOf(tables, table, []);
    if (!(await ask({
      title: `Delete the ${noun} ${table}?`,
      body: <><p>{view ? 'The view is deleted. The tables that it reads from stay.' : 'The table is deleted with all of its rows, indexes and triggers. Workers that use it get errors.'}</p>{effects.map((e) => <p key={e}>{e}</p>)}<p>{view ? 'Its SQL stands in the structure. Copy it if you may need it again.' : way(tables.travels)}</p><pre className="s-ask st-sql">{sql}</pre></>,
      action: `Delete ${noun}`, typeToConfirm: view ? undefined : table,
    }))) return;
    await send(tables.run, { sql, params: [] });
    toast.ok(view ? 'View deleted' : 'Table deleted');
    onGone();
    tables.onChanged();
  }, { needs: NEEDS });
  // Tables of a module belong to another table, which takes them along.
  if (shape.kind !== 'table' && shape.kind !== 'view' && shape.kind !== 'virtual') return null;
  return <div className="setting"><div className="grow"><h3>Delete this {noun}</h3><p>{view ? 'The tables that it reads from stay.' : 'All of its rows are deleted.'}</p></div><Button kind="danger" busy={drop.isPending} onClick={() => drop.mutate()}><Trash2 size={14} /> Delete {noun}</Button></div>;
}
