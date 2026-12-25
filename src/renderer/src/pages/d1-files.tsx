import { Download, Upload } from 'lucide-react';
import { useState } from 'react';
import type { SqlChoice, SqlPlan } from '../../../shared/types';
import { useAccount } from '../lib/account';
import { bridge, call, explain, get, useApi } from '../lib/api';
import { bytes } from '../lib/format';
import { exact, isMoving, some, sqlWarnings } from '../lib/moves';
import { VIRTUAL_TABLES } from '../lib/sql';
import type { D1Raw } from '../lib/types';
import { ask, Button, Card, CopyButton, Dialog, Field } from '../ui/kit';
import { toast } from '../ui/toast';
import { answer, Note, Problems, useFollow, useMoves, Warn } from './moves';

const NEEDS = 'D1 Write';

interface Place {
  id: string;
  path: string;
  name: string;
  tables: string[];
}

function useDatabase({ id, name }: Place) {
  const account = useAccount();
  return {
    place: { accountId: account.id, id, name },
    follow: useFollow(NEEDS, [['d1-tables', id], ['d1-rows', id], ['d1-shape', id], ['d1-bookmark', id], ['d1-virtual', id], ['d1-database', id]]),
    // Cloudflare does one of them at a time.
    busy: useMoves(id).some(isMoving),
  };
}

export function ExportCard(props: Place) {
  const { id, path, name, tables } = props;
  const { place, follow, busy } = useDatabase(props);
  const [contents, setContents] = useState<SqlChoice['contents']>('all');
  const [only, setOnly] = useState<string[]>([]);
  const virtual = useApi(['d1-virtual', id], async () => {
    const { result } = await call<D1Raw[]>({ method: 'POST', path: `${path}/raw`, body: { sql: VIRTUAL_TABLES } });
    return (result?.[0]?.results.rows ?? []).map(([table]) => String(table));
  });
  const start = async () => {
    const chosen = tables.filter((t) => only.includes(t));
    if (!(await ask({ title: `Export ${name}?`, body: 'The database does not answer queries while Cloudflare writes the file, so Workers that use it fail for that time. This takes longer the larger it is.', action: 'Export', safe: true }))) return;
    void follow(bridge.data.exportSql(place, { tables: chosen, contents }));
  };
  return (
    <Card title="Export as SQL" pad>
      <div className="stack">
        <p className="muted">Saves the database as a file on this computer. You can import it again here, or open it with SQLite.</p>
        {!!virtual.data?.length && <Warn>Cloudflare does not export databases with virtual tables: {virtual.data.join(', ')}. Delete them first, and create them again after the export.</Warn>}
        <Field label="Contents"><select value={contents} onChange={(e) => setContents(e.target.value as SqlChoice['contents'])}><option value="all">Tables and their rows</option><option value="schema">Only the structure</option><option value="data">Only the rows</option></select></Field>
        {tables.length > 1 && (
          <div className="field" role="group" aria-label="Tables">
            <span>Tables</span>
            <div className="checks">{tables.map((t) => <label key={t}><input type="checkbox" checked={only.includes(t)} onChange={() => setOnly(only.includes(t) ? only.filter((x) => x !== t) : [...only, t])} /> <span className="mono truncate">{t}</span></label>)}</div>
            <span className="hint">{only.length ? `Exports ${exact(only.length)} of ${exact(tables.length)} tables.` : 'Exports every table unless you select some.'}</span>
          </div>
        )}
        <div><Button kind="primary" disabled={busy || !name} onClick={start}><Download size={14} /> Export</Button></div>
      </div>
    </Card>
  );
}

export function ImportCard(props: Place & { /** Time Travel can take it back. */ travels: boolean }) {
  const { path, name, tables, travels } = props;
  const { place, follow, busy } = useDatabase(props);
  const [looking, setLooking] = useState(false);
  const [refused, setRefused] = useState<SqlPlan | null>(null);
  const choose = async () => {
    setLooking(true);
    try {
      const plan = await answer(bridge.data.chooseSql(place));
      if (!plan) return;
      if (plan.problems.length) return setRefused(plan);
      // Without a way back, the person has to know that before.
      const bookmark = travels ? await get<{ bookmark?: string }>(`${path}/time_travel/bookmark`).then((r) => r.bookmark, () => undefined) : undefined;
      const yes = await ask({ title: `Import into ${name}?`, body: <Before plan={plan} tables={tables} bookmark={bookmark} />, action: 'Import', typeToConfirm: name });
      if (yes) void follow(bridge.data.importSql(plan.id, !bookmark));
    } catch (e) {
      toast.error(explain(e, NEEDS));
    } finally {
      setLooking(false);
    }
  };
  return (
    <Card title="Import SQL" pad>
      <div className="stack">
        <p className="muted">Runs the statements of an SQL file, up to 300 MB. You see what the file does before anything is sent.</p>
        <div><Button busy={looking} disabled={busy || !name} onClick={choose}>{!looking && <Upload size={14} />} Choose a file</Button></div>
      </div>
      {refused && (
        <Dialog title="Import SQL" onClose={() => setRefused(null)} footer={<Button kind="primary" onClick={() => setRefused(null)}>Close</Button>}>
          <Problems title={`${refused.file} cannot be imported`} list={refused.problems} />
        </Dialog>
      )}
    </Card>
  );
}

function Before({ plan, tables, bookmark }: { plan: SqlPlan; tables: string[]; bookmark?: string }) {
  const warnings = sqlWarnings(plan, tables);
  return (
    <div className="move-body">
      <p><b className="mono">{plan.file}</b>, {bytes(plan.size)}, {some(plan.statements, 'statement')}</p>
      {warnings.length > 0 && <Warn>{warnings.map((w) => <span key={w} style={{ display: 'block' }}>{w}</span>)}</Warn>}
      <p>While Cloudflare runs the file, the database does not answer queries, so Workers that use it fail for that time. Once it has begun, it cannot be stopped.</p>
      {bookmark ? (
        <>
          <Note>If the result is wrong, Time Travel can take the database back. The bookmark of this moment is below, and you see the one from right before the import when it has ended.</Note>
          <div className="inset row"><span className="mono break grow">{bookmark}</span><CopyButton text={bookmark} label="Copy bookmark" /></div>
        </>
      ) : <Warn>Cloudflare gave no bookmark for Time Travel, so there is no way back. Export the database first.</Warn>}
    </div>
  );
}
