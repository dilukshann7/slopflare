import { ArrowUpRight } from 'lucide-react';
import { useState } from 'react';
import { useAccount } from '../lib/account';
import { getAll, useApi } from '../lib/api';
import { ago, dateTime } from '../lib/format';
import type { Zone } from '../lib/types';
import { changes } from '../lib/zaraz';
import { Async, Button, Card, Dialog, Empty, FormError } from '../ui/kit';
import { Changes, type PartProps } from './zaraz';
import { dashboard, READS, useRestore, useVersion, useVersions, type HistoryRow, type Setup } from './zaraz-use';

const STEP = 20;

interface Member {
  user?: { id?: string; email?: string; first_name?: string | null; last_name?: string | null };
}

/** Names of the people in the account by their ID. The list is only a help, so a refusal does not matter. */
function usePeople() {
  const account = useAccount();
  const query = useApi(['zaraz-people', account.id], () => getAll<Member>(`/accounts/${account.id}/members`));
  return (id: string) => {
    const user = query.data?.find((m) => m.user?.id === id)?.user;
    // Without the list, nothing can be said about who it was.
    return { name: user && ([user.first_name, user.last_name].filter(Boolean).join(' ') || user.email), email: user?.email, unknown: query.data ? 'Not in this account any more' : query.error ? 'Your token cannot read names' : '' };
  };
}

export function Versions({ zone, setup }: PartProps) {
  const [limit, setLimit] = useState(STEP);
  const [open, setOpen] = useState<{ row: HistoryRow; seen: Setup } | null>(null);
  const query = useVersions(zone, limit);
  const person = usePeople();
  return (
    <Card title="History" actions={!!query.data?.length && <Button onClick={() => dashboard(zone, 'history')}><ArrowUpRight size={14} /> Open the dashboard</Button>}>
      <Async query={query} needs={READS}>
        {(rows) => !rows.length ? (
          <Empty title="No versions yet">{setup.live ? 'Cloudflare keeps a version of every setup that you publish. For that, choose “Draft first” above.' : 'Every setup that you publish is kept here, so that you can go back to it.'}</Empty>
        ) : (
          <>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Note</th><th>Published by</th><th>When</th><th><span className="sr">Change</span></th></tr></thead>
                <tbody>
                  {rows.map((row) => {
                    const who = person(row.userId), note = row.description || 'Without a note';
                    return (
                      <tr key={row.id}>
                        <td><button className="link break" onClick={() => setOpen({ row, seen: setup })}>{note}</button></td>
                        <td><div className="cell" title={who.email ?? row.userId}>{who.name ?? <span className="muted">{who.unknown}</span>}</div></td>
                        <td><span title={dateTime(row.updatedAt)}>{ago(row.updatedAt)}</span></td>
                        <td className="end"><Button aria-label={`Compare and restore: ${note}, ${dateTime(row.updatedAt)}`} onClick={() => setOpen({ row, seen: setup })}>Compare</Button></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {rows.length >= limit && <div className="table-foot"><span /><Button busy={query.isFetching} onClick={() => setLimit(limit + STEP)}>Show more</Button></div>}
          </>
        )}
      </Async>
      {open && <RestoreDialog zone={zone} setup={open.seen} row={open.row} onClose={() => setOpen(null)} />}
    </Card>
  );
}

function RestoreDialog({ zone, setup, row, onClose }: { zone: Zone; setup: Setup; row: HistoryRow; onClose: () => void }) {
  const query = useVersion(zone, row.id);
  const restore = useRestore(zone, onClose);
  const list = query.data && changes(setup.doc, query.data);
  return (
    <Dialog
      wide title={`Version from ${dateTime(row.updatedAt)}`} stay={restore.isPending} onClose={() => { if (!restore.isPending) onClose(); }} onSubmit={() => list && restore.mutate({ seen: setup, id: row.id })}
      footer={<><Button disabled={restore.isPending} onClick={onClose}>Close</Button><Button type="submit" kind={setup.live ? 'danger' : 'primary'} className="solid" disabled={!list} busy={restore.isPending}>Restore this version</Button></>}
    >
      {row.description && <p>{row.description}</p>}
      <p className="muted">{setup.live ? 'If you restore it, this replaces the whole setup, and all visitors get it at once.' : 'If you restore it, this becomes your draft and replaces the one that you have. Visitors notice nothing until you publish.'}</p>
      <h3>What would change</h3>
      <Async query={query} bare rows={3} needs={READS}>{() => <Changes list={list!} empty="Slopflare sees no difference to what you have now." />}</Async>
      <FormError error={restore.error} attempt={restore.submittedAt} />
    </Dialog>
  );
}
