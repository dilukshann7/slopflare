import { useQueryClient, type QueryKey } from '@tanstack/react-query';
import { CircleAlert, Info, TriangleAlert, Undo2, X } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import type { ApiResponse, Move } from '../../../shared/types';
import { bridge, CfError, explain } from '../lib/api';
import { visible } from '../lib/format';
import { exact, isMoving, moveAdvice, moveNews, moveShare, moveText, some } from '../lib/moves';
import { keep } from '../lib/transfers';
import { Button, Card, CopyButton, IconButton } from '../ui/kit';
import { toast } from '../ui/toast';
import './moves.css';
import './uploads.css';

const moves = keep<Move>(bridge.data.onMove);
export const hideMoves = moves.hide;

/** Exports and imports of one database or namespace, which go on when its page is left. */
export const useMoves = (id: string) => moves.use().filter((m) => m.place.id === id);

/** The answer of the main process, or the error that Cloudflare gave it. Null if the person chose no file. */
export async function answer<T>(work: Promise<ApiResponse<T>>) {
  const res = await work;
  if (!res.ok) throw new CfError(res.errors, res.status);
  return res.result as T;
}

/** Waits for the end of an export or import, and tells how it went. The page may be another one by then. */
export function useFollow(needs: string, refresh: QueryKey[]) {
  const client = useQueryClient();
  return async (work: Promise<Move | null>) => {
    const move = await work.catch((e: Error) => void toast.error(explain(e, needs)));
    if (!move) return;
    const { ok, error } = moveNews(move);
    if (ok) toast.ok(ok);
    if (error) toast.error(error);
    // The way back after an import into a database stays on its page.
    if (ok && !move.bookmark) moves.hide([move.id]);
    if (move.kind.endsWith('import')) await Promise.all(refresh.map((queryKey) => client.invalidateQueries({ queryKey })));
  };
}

const NOUN = { 'd1-export': 'Export', 'kv-export': 'Export', 'd1-import': 'Import', 'kv-import': 'Import' };

/** Everything that is on its way for one database or namespace, and what became of it. `onUndo` takes a database back to before an import. */
export function MoveCard({ list, needs, onUndo, undoing }: { list: Move[]; needs: string; onUndo?: (bookmark: string) => void; undoing?: boolean }) {
  const content = useRef<HTMLDivElement>(null), before = useRef(list.length);
  // In a small window, the button that starts one is so far down the page that nothing else would show that it runs.
  useEffect(() => {
    if (list.length > before.current) content.current?.closest('.card')?.scrollIntoView({ block: 'nearest' });
    before.current = list.length;
  }, [list.length]);
  if (!list.length) return null;
  const over = !list.some(isMoving), one = NOUN[list[0].kind];
  return (
    <Card pad title={over ? (list.every((m) => m.state === 'done' && !m.failed && !m.unsure) ? 'Imported' : `${one} ended with a problem`) : one === 'Export' ? 'Exporting' : 'Importing'} actions={over && <IconButton label={`Hide the ${one.toLowerCase()}`} title="Hide" onClick={() => moves.hide(list.map((m) => m.id))}><X size={16} /></IconButton>}>
      <div className="stack" ref={content}>
        {list.map((m) => {
          const share = moveShare(m), advice = moveAdvice(m), what = `${NOUN[m.kind]} of ${m.file}`;
          return (
            <div className="up-row move-row" key={m.id}>
              <div className="grow">
                <div className="row between small"><span className="truncate" title={m.file}>{m.file}</span><span className="up-state">{moveText(m)}</span></div>
                {m.state !== 'done' && m.state !== 'error' && <div className={`upload ${share === undefined ? 'up-wait' : ''}`} role="progressbar" aria-label={what} aria-valuenow={share === undefined ? undefined : Math.round(share)}><i style={{ width: `${share ?? 100}%` }} /></div>}
                {isMoving(m) && m.kind.startsWith('d1') && m.step === 'work' && <p className="small muted">The database answers no queries until this has ended.{m.fixed && ' It cannot be stopped any more.'}</p>}
                {m.failure && <p className="form-error small">{explain(new CfError(m.failure.errors, m.failure.status), m.kind === 'kv-export' ? `${needs} Read` : needs)}</p>}
                {advice && <p className="small">{advice}</p>}
                {m.state === 'done' && m.statements !== undefined && <p className="small muted">{some(m.statements, 'statement')}{m.written !== undefined && `, ${some(m.written, 'row')} written`}</p>}
                {m.failed && (
                  <details className="move-more small" open>
                    <summary>Cloudflare did not take {some(m.failed.count, 'pair')}. Import the file again to try once more.</summary>
                    <div className="move-names mono">{m.failed.keys.map((k) => <div key={k} className="break">{visible(k)}</div>)}</div>
                    {m.failed.count > m.failed.keys.length && <p className="muted">and {exact(m.failed.count - m.failed.keys.length)} more</p>}
                  </details>
                )}
                {!isMoving(m) && m.bookmark && (m.state === 'done' || m.unsure) && onUndo && (
                  <div className="move-back">
                    <p className="small muted">If the result is wrong, undo the import, or go back to this bookmark from before it with Time Travel.</p>
                    <div className="inset row"><span className="mono break grow">{m.bookmark}</span><CopyButton text={m.bookmark} label="Copy the bookmark from before the import" /></div>
                    <Button busy={undoing} onClick={() => onUndo(m.bookmark!)}><Undo2 size={14} /> Undo import</Button>
                  </div>
                )}
              </div>
              {isMoving(m) && !m.fixed && <Button aria-label={`Cancel the ${NOUN[m.kind].toLowerCase()} of ${m.file}`} onClick={() => bridge.data.cancel(m.id)}>Cancel</Button>}
            </div>
          );
        })}
      </div>
    </Card>
  );
}

export const Problems = ({ title, list }: { title: string; list: string[] }) => <div className="error-box bare" role="alert"><CircleAlert size={17} /><div className="grow stack tight"><strong>{title}</strong>{list.map((p) => <p key={p} className="small">{p}</p>)}</div></div>;
export const Note = ({ children }: { children: ReactNode }) => <div className="note-box"><Info size={15} /><span className="break">{children}</span></div>;
export const Warn = ({ children }: { children: ReactNode }) => <div className="move-warn"><TriangleAlert size={15} /><span className="break">{children}</span></div>;
