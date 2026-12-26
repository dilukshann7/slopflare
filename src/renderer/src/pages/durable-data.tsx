import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye, Play, RefreshCw, Table2 } from 'lucide-react';
import { useState } from 'react';
import { useAccount } from '../lib/account';
import { bridge, call, enc, explainText, useAction, type CfError } from '../lib/api';
import { costText, momentProblem, refName, refTarget, refText, shownValue, TABLES, type ObjectRef, type QueryAnswer, type Result } from '../lib/durable';
import { num } from '../lib/format';
import { changesData, quoteIdent } from '../lib/sql';
import { DateInput } from '../ui/date-input';
import { ask, Async, Button, Card, CopyButton, Dialog, Empty, ErrorBox, Field, FormError, SearchBox, Segmented, Switch } from '../ui/kit';
import { Grid, SqlEditor } from '../ui/sql';
import { Choices } from '../ui/steps';
import { toast } from '../ui/toast';

const NEEDS = 'Workers Scripts Write';
/** Until the app is closed: the objects that somebody chose to look into, and what was typed for them. */
const agreed = new Set<string>(), typed = new Map<string, string>();

const pathOf = (account: string, namespace: string) => `/accounts/${account}/workers/durable_objects/namespaces/${enc(namespace)}`;

/** Runs SQL inside an object. Every call is one request to it. */
function useRun(namespace: string, at: ObjectRef) {
  const account = useAccount();
  return async (sql: string): Promise<Result> => {
    const { result } = await call<QueryAnswer>({ method: 'POST', path: `${pathOf(account.id, namespace)}/query/v2`, body: { ...refTarget(at), queries: [{ sql }] } });
    if (result?.error) throw new Error(result.error);
    const [first] = result?.results ?? [];
    return first ?? { columns: [], rows: [], meta: { rows_read: 0, rows_written: 0 } };
  };
}
type Run = ReturnType<typeof useRun>;

/** Every query costs something and wakes the object, so it runs only when somebody asks for it, and never by itself again. */
const useLook = <T,>(queryKey: unknown[], queryFn: () => Promise<T>) => useQuery<T, CfError>({ queryKey, queryFn, staleTime: Infinity, gcTime: 5 * 60_000, retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false, placeholderData: keepPreviousData as never });

/** The tables of one object. Nothing is asked until a person agrees, because this wakes the object and costs something. */
export function ObjectData({ namespace, at }: { namespace: string; at: ObjectRef }) {
  const key = `${namespace}/${refText(at)}`, [open, setOpen] = useState(agreed.has(key));
  if (open) return <Database id={key} namespace={namespace} at={at} />;
  return (
    <Card>
      <Empty title="Look into this object" action={<Button kind="primary" onClick={() => { agreed.add(key); setOpen(true); }}><Eye size={14} /> Open its data</Button>}>
        This runs SQL inside the live object. A sleeping object wakes up, and each look counts as a request and for the rows that it reads, as if your Worker had called it. Cloudflare also writes every query into your audit log. Nothing is changed unless you allow it. To look without waking the object, export its data instead.
      </Empty>
    </Card>
  );
}

interface Table { name: string; type: string; sql: string }

function Database({ id, namespace, at }: { id: string; namespace: string; at: ObjectRef }) {
  const client = useQueryClient(), run = useRun(namespace, at), [view, setView] = useState<'tables' | 'sql'>('tables'), [text, setText] = useState(''), [picked, setPicked] = useState<string | null>(null);
  const query = useLook(['durable-tables', id], async () => (await run(TABLES)).rows.map(([name, type, sql]): Table => ({ name: String(name), type: String(type), sql: String(sql ?? '') })));
  const list = query.data ?? [], shown = list.filter((t) => t.name.toLowerCase().includes(text.trim().toLowerCase())), table = list.find((t) => t.name === picked) ?? list[0];
  const choice = <Segmented label="Show" value={view} onChange={setView} options={[['tables', 'Tables'], ['sql', 'SQL']]} />;
  if (view === 'sql') return <div className="stack">{choice}<Console id={id} run={run} tables={list.map((t) => t.name)} onChanged={() => { client.removeQueries({ queryKey: ['durable-rows', id] }); void query.refetch(); }} /></div>;
  return (
    <div className="stack">
      {choice}
      <Async query={query} needs={NEEDS} bare>
        {() => !list.length ? <Card><Empty title="No tables">This object has saved nothing with SQL. Values that it saved with the key-value methods are not shown here, but they are part of an export. If you searched by name, check that it is written exactly as in your Worker.</Empty></Card> : (
          <div className="s-panes">
            <Card title={list.length > 8 || text ? <SearchBox value={text} onChange={setText} placeholder="Filter tables" /> : <><h2>Tables</h2><span className="count">{num(list.length)}</span></>}>
              {!shown.length ? <Empty title={`No table is named like “${text}”`} /> : (
                <div className="s-keys">
                  {shown.map((t) => (
                    <div key={t.name} className="s-key" aria-current={t === table}>
                      <button type="button" aria-current={t === table} title={t.type === 'view' ? `${t.name} (view)` : t.name} onClick={() => setPicked(t.name)}>{t.type === 'view' ? <Eye size={14} /> : <Table2 size={14} />}<span className="truncate">{t.name}</span></button>
                    </div>
                  ))}
                </div>
              )}
            </Card>
            {table && <Rows key={table.name} id={id} table={table} run={run} />}
          </div>
        )}
      </Async>
    </div>
  );
}

const PAGE = 50;
const cells = (rows: Result['rows']) => rows.map((row) => row.map(shownValue));

function Rows({ id, table, run }: { id: string; table: Table; run: Run }) {
  const [page, setPage] = useState(0), [made, setMade] = useState(false);
  // One more than fits says whether there is another page.
  const query = useLook(['durable-rows', id, table.name, page], () => run(`SELECT * FROM ${quoteIdent(table.name)} LIMIT ${PAGE + 1} OFFSET ${page * PAGE}`));
  return (
    <Card
      title={<h2 className="break">{table.name}</h2>}
      actions={<><Segmented label="Show of this table" value={made ? 'made' : 'rows'} onChange={(v) => setMade(v === 'made')} options={[['rows', 'Rows'], ['made', 'Structure']]} />{!made && <Button busy={query.isFetching} onClick={() => query.refetch()}>{!query.isFetching && <RefreshCw size={14} />} Look again</Button>}</>}
    >
      {made ? <div className="s-sql"><div className="inset s-code"><pre>{table.sql}</pre></div><CopyButton text={table.sql} label="Copy SQL" /></div> : (
        <Async query={query} needs={NEEDS} rows={8}>
          {(result) => (
            <>
              {result.rows.length ? <Grid columns={result.columns} rows={cells(result.rows.slice(0, PAGE))} /> : <Empty title={page ? 'No more rows' : 'This table is empty'} />}
              <div className="table-foot">
                <span>{result.rows.length > 0 && `Rows ${num(page * PAGE + 1)} to ${num(page * PAGE + Math.min(PAGE, result.rows.length))}. `}{costText([result])}.</span>
                {(page > 0 || result.rows.length > PAGE) && <span className="row"><Button disabled={!page || query.isFetching} onClick={() => setPage(page - 1)}>Previous</Button><Button disabled={result.rows.length <= PAGE || query.isFetching} onClick={() => setPage(page + 1)}>Next</Button></span>}
              </div>
            </>
          )}
        </Async>
      )}
    </Card>
  );
}

const MOST = 500;

function Console({ id, run, tables, onChanged }: { id: string; run: Run; tables: string[]; onChanged: () => void }) {
  const [sql, setSql] = useState(typed.get(id) ?? ''), [writes, setWrites] = useState(false);
  const [state, setState] = useState<{ busy?: boolean; result?: Result; error?: Error; wrong?: string; attempt: number }>({ attempt: 0 });
  const execute = async () => {
    const text = sql.trim(), changes = changesData(text);
    if (!text || state.busy) return;
    if (changes && !writes) return setState((s) => ({ attempt: s.attempt + 1, wrong: 'This statement can change data. Turn on “Allow changes” first if you want that.' }));
    if (changes && !(await ask({ title: 'Change data in the live object?', body: <>This runs in the object that your Worker uses right now. There is no undo here.<pre className="s-ask" style={{ marginTop: 8 }}>{text}</pre></>, action: 'Run statement' }))) return;
    setState((s) => ({ ...s, busy: true, wrong: undefined }));
    try {
      const result = await run(text);
      setState((s) => ({ attempt: s.attempt, result }));
    } catch (error) {
      setState((s) => ({ attempt: s.attempt, error: error as Error }));
    }
    if (changes) onChanged();
  };
  const { result } = state;
  return (
    <>
      <Card title="SQL" actions={<span className="row"><span className="muted small">Allow changes</span><Switch label="Allow changes" checked={writes} onChange={(on) => { setWrites(on); setState((s) => ({ ...s, wrong: undefined })); }} /></span>}>
        <SqlEditor value={sql} onChange={(text) => { typed.set(id, text); setSql(text); }} onRun={() => void execute()} tables={tables} />
        {state.wrong && <div className="cx-wrong"><FormError error={state.wrong} attempt={state.attempt} /></div>}
        <div className="s-run"><Button kind="primary" busy={state.busy} disabled={!sql.trim()} onClick={() => void execute()}><Play size={13} /> Run</Button><span className="muted small">Ctrl Enter. Each run is a request to the live object. Use LIMIT to read fewer rows.</span></div>
      </Card>
      {state.error && <Card><ErrorBox error={state.error} needs={NEEDS} /></Card>}
      {result && (
        <Card title={<><h2>Result</h2><span className="muted small">{costText([result])}</span></>}>
          {!result.columns.length || !result.rows.length ? <Empty title="No rows came back">{result.meta.rows_written ? 'The change was made.' : undefined}</Empty> : <Grid columns={result.columns} rows={cells(result.rows.slice(0, MOST))} />}
          {result.rows.length > MOST && <div className="table-foot"><span>These are the first {num(MOST)} of {num(result.rows.length)} rows.</span></div>}
        </Card>
      )}
    </>
  );
}

/* ---------- Export ---------- */

const local = (t: number) => { const d = new Date(t); return new Date(t - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16); };

/** Saves the database of an object as a file. Cloudflare reads it from its store, so the object keeps sleeping. */
export function ExportDialog({ namespace, at, onClose }: { namespace: string; at: ObjectRef; onClose: () => void }) {
  const account = useAccount(), [when, setWhen] = useState<'now' | 'then'>('now'), [moment, setMoment] = useState(() => local(Date.now() - 86_400_000)), [wrong, setWrong] = useState<string | null>(null), [attempt, setAttempt] = useState(0);
  const save = useAction(async () => {
    const res = await bridge.download({ path: `${pathOf(account.id, namespace)}/export`, query: { ...refTarget(at), ...(when === 'then' && { timestamp: new Date(moment).toISOString() }) } }, `${refName(at).replace(/[^\w.-]+/g, '-').slice(0, 64)}.zip`);
    if (!res) return;
    if (!res.ok) throw new Error(explainText(res.error ?? 'The export failed', NEEDS));
    toast.ok(`Saved to ${res.path}`);
    onClose();
  }, { needs: NEEDS, inline: true });
  const submit = () => { const text = when === 'then' ? momentProblem(moment) : null; setWrong(text); setAttempt(attempt + 1); if (!text && !save.isPending) save.mutate(); };
  return (
    <Dialog title="Export this object" stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={submit} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending}>Export</Button></>}>
      <p className="muted">You get everything that the object has saved, as a ZIP file with an SQLite database. The object is not woken up.</p>
      <Choices label="Which state?" value={when} onChange={setWhen} options={[['now', 'The latest', 'What was written in the last moments can be missing if the object is busy.'], ['then', 'An earlier one', 'As it was at a moment in the last 30 days.']]} />
      {when === 'then' && <Field label="Day and time"><DateInput type="datetime-local" value={moment} min={local(Date.now() - 30 * 86_400_000)} max={local(Date.now())} onChange={(e) => setMoment(e.target.value)} /></Field>}
      <p className="muted small">Keep main.sqlite and main.sqlite-wal from the ZIP file in the same folder, because the second one holds the latest changes.</p>
      <FormError error={wrong ?? save.error} attempt={attempt} />
      {save.error && !wrong && <p className="muted small">An object that has saved nothing cannot be exported. If you searched by name, check that it is written exactly as in your Worker.</p>}
    </Dialog>
  );
}
