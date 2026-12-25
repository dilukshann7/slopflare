import { Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { call, CfError, enc, get, getAll, useAction, useApi } from '../lib/api';
import { ago, dateTime, num } from '../lib/format';
import { oldDeployments } from '../lib/releases';
import type { PagesDetail } from '../lib/storage';
import type { PagesDeployment } from '../lib/types';
import { Async, Button, Dialog, Empty, FormError } from '../ui/kit';
import { toast } from '../ui/toast';

const NEEDS = 'Cloudflare Pages';
/** Cloudflare itself keeps little more than the newest 100. */
const MOST = 1000;
const count = (n: number) => `${num(n)} deployment${n === 1 ? '' : 's'}`;
const branchOf = (d: PagesDeployment) => d.deployment_trigger?.metadata?.branch;

/** A button that deletes what neither visitors nor branches use any more. */
export function DeleteOld({ path, refresh }: { path: string; refresh: string[][] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}><Trash2 size={13} /> Delete old deployments</Button>
      {open && <Old path={path} refresh={refresh} onClose={() => setOpen(false)} />}
    </>
  );
}

function Old({ path, refresh, onClose }: { path: string; refresh: string[][]; onClose: () => void }) {
  const [only, setOnly] = useState({ preview: true, production: false });
  const [done, setDone] = useState<number | null>(null);
  const [kept, setKept] = useState<{ deployment: PagesDeployment; why: string }[]>([]);
  const stop = useRef(false);
  useEffect(() => () => { stop.current = true; }, []);

  const query = useApi(['pages-old-deployments', path], async () => {
    const [project, all] = await Promise.all([get<PagesDetail>(path), getAll<PagesDeployment>(`${path}/deployments`, {}, 25, MOST)]);
    return { old: oldDeployments(all, project.canonical_deployment?.id), all: all.length };
  });
  const remove = useAction(async (list: PagesDeployment[]) => {
    stop.current = false;
    setKept([]);
    setDone(0);
    // A rollback in the meantime makes an old deployment the live one.
    const live = (await get<PagesDetail>(path)).canonical_deployment?.id;
    const refused: typeof kept = [];
    let deleted = 0;
    for (const deployment of list) {
      if (stop.current) break;
      if (deployment.id === live) continue;
      try {
        // Never with "force": Cloudflare then also deletes what an address still shows.
        await call({ method: 'DELETE', path: `${path}/deployments/${enc(deployment.id)}` });
        setDone(++deleted);
      } catch (error) {
        // A refusal of one deployment says nothing about the others. A missing permission or connection does.
        if (!(error instanceof CfError) || error.denied || error.rejected || error.status < 400 || error.status >= 500 || error.status === 429) throw error;
        if (error.status === 404) continue;
        refused.push({ deployment, why: error.message });
        setKept([...refused]);
      }
    }
    if (deleted) toast.ok(`${count(deleted)} deleted`);
    if (!refused.length && !stop.current) onClose();
  }, { refresh: [['pages-old-deployments', path], ['pages-deployments', path], ...refresh], needs: NEEDS, inline: true });

  const old = query.data?.old ?? [];
  const chosen = old.filter((d) => only[d.environment]);
  const amount = (env: PagesDeployment['environment']) => num(old.filter((d) => d.environment === env).length);
  const busy = remove.isPending;
  return (
    <Dialog
      wide
      title="Delete old deployments"
      stay={busy}
      onClose={() => { if (!busy) onClose(); }}
      onSubmit={() => { if (chosen.length && !busy) remove.mutate(chosen); }}
      footer={<><Button onClick={() => { if (busy) stop.current = true; else onClose(); }}>{busy ? 'Stop' : 'Close'}</Button><Button type="submit" kind="danger" busy={busy} disabled={!chosen.length}>{busy ? `${num(done)} of ${num(chosen.length)} deleted` : `Delete ${count(chosen.length)}`}</Button></>}
    >
      <Async query={query} bare rows={5} needs={NEEDS}>
        {({ all }) => !old.length ? <Empty title="Nothing to delete">The live deployment and the newest of each branch stay, and there are no others.</Empty> : (
          <div className="stack">
            <p>The live deployment and the newest of each branch stay. What you delete loses its own address, and nobody can bring it back.</p>
            <div className="checks">
              <label><input type="checkbox" checked={only.preview} disabled={busy} onChange={(e) => setOnly({ ...only, preview: e.target.checked })} /> <span>Previews ({amount('preview')})</span></label>
              <label><input type="checkbox" checked={only.production} disabled={busy} onChange={(e) => setOnly({ ...only, production: e.target.checked })} /> <span>Production ({amount('production')}) <span className="muted small">You cannot roll back to these afterwards</span></span></label>
            </div>
            {!!chosen.length && (
              <div className="table-wrap" style={{ maxHeight: 240, overflowY: 'auto' }} role="group" tabIndex={0} aria-label="Deployments to delete">
                <table>
                  <thead><tr><th>Commit</th><th>Branch</th><th>Created</th></tr></thead>
                  <tbody>{chosen.map((d) => <tr key={d.id}><td><div className="cell">{d.deployment_trigger?.metadata?.commit_message?.split('\n')[0] || d.short_id}</div></td><td className="muted"><div className="cell">{branchOf(d) ?? ''}</div></td><td className="muted" style={{ whiteSpace: 'nowrap' }} title={dateTime(d.created_on)}>{ago(d.created_on)}</td></tr>)}</tbody>
                </table>
              </div>
            )}
            {all >= MOST && <p className="muted small">Only the newest {num(MOST)} deployments are looked at.</p>}
          </div>
        )}
      </Async>
      {!!kept.length && !busy && (
        <div className="inset" role="status">
          <p><b>{count(kept.length)} stayed</b>, because Cloudflare refused to delete {kept.length === 1 ? 'it' : 'them'}.</p>
          {[...new Set(kept.map((k) => k.why))].slice(0, 3).map((why) => <p key={why} className="muted small break">{why}</p>)}
          <p className="muted small">You can delete a deployment with an address of its own from its row in the list.</p>
        </div>
      )}
      {remove.error && <FormError error={`${done ? `${count(done)} deleted before this happened. ` : ''}${remove.error.message}`} />}
    </Dialog>
  );
}
