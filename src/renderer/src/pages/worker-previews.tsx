import { ExternalLink, List, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useAccount } from '../lib/account';
import { bridge, call, enc, get, getAll, useAction, useApi } from '../lib/api';
import { ago, dash, dateTime, num } from '../lib/format';
import { withBranches, type Preview, type PreviewBuild } from '../lib/worker-settings';
import { ask, Async, Button, Card, CopyButton, Dialog, Empty, IconButton, SearchBox, Switch } from '../ui/kit';

const NEEDS = 'Workers Scripts';
type Row = ReturnType<typeof withBranches>[number];
const COMMAND = 'npx wrangler preview';
const short = (url: string) => url.replace(/^https:\/\//, '').replace(/\/$/, '');

/** Environments of branches, each with an address of its own. */
export function Previews({ tag, git }: { tag: string; /** Whether the Worker is built from a repository. */ git: boolean }) {
  const account = useAccount();
  const base = `/accounts/${account.id}/workers/workers/${enc(tag)}/previews`, key = ['worker-previews', account.id, tag];
  const builds = `/accounts/${account.id}/builds/workers/${enc(tag)}/previews`;
  const query = useApi(key, () => getAll<Preview>(base, { order_by: 'deployed_on', order: 'desc' }, 100));
  const branches = useApi(['worker-preview-builds', account.id, tag], () => getAll<PreviewBuild>(builds, {}, 100), { enabled: git });
  const [text, setText] = useState('');
  const [open, setOpen] = useState<Row | null>(null);
  const remove = useAction((p: Row) => call({ method: 'DELETE', path: `${base}/${enc(p.id)}` }), { success: 'Preview deleted', refresh: [key, ['worker-preview-builds', account.id, tag]], needs: NEEDS });
  const words = text.trim().toLowerCase();
  const rows = withBranches(query.data ?? [], branches.data ?? []), shown = rows.filter((p) => !words || p.name.toLowerCase().includes(words) || p.git?.branch?.toLowerCase().includes(words));
  return (
    <Card title={<><h2>Previews of branches</h2>{rows.length > 0 && <span className="count">{num(rows.length)}</span>}</>} actions={rows.length > 8 && <SearchBox value={text} onChange={setText} placeholder="Filter previews" />}>
      <Async query={query} rows={3} needs={NEEDS}>
        {() => !rows.length ? (
          <Empty title="No previews yet">A preview runs a branch of your project under this Worker, with its own address, variables and data. {git ? 'Push to another branch, or run this in your project:' : 'Run this in your project, on another branch:'} <span className="s-command inset"><code>{COMMAND}</code><CopyButton text={COMMAND} label="Copy command" /></span></Empty>
        ) : !shown.length ? <Empty title={`Nothing matches “${text.trim()}”`} /> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Name</th><th>Address</th><th>Last deployment</th><th><span className="sr">Actions</span></th></tr></thead>
            <tbody>{shown.map((p) => (
              <tr key={p.id}>
                <td><div className="cell" title={p.name}>{p.name}</div>{p.git?.branch && p.git.branch !== p.name && <div className="mono faint cell">{p.git.branch}</div>}{p.git?.auto_build === false && <div className="faint small">Not built after a push</div>}</td>
                <td>{p.urls?.[0] ? <div className="cell ws-address"><button className="link mono" title={p.urls[0]} onClick={() => bridge.openExternal(p.urls![0])}>{short(p.urls[0])}</button></div> : <span className="faint">{dash}</span>}</td>
                <td className="muted" title={p.deployed_on ? dateTime(p.deployed_on) : undefined}>{p.deployed_on ? ago(p.deployed_on) : 'Never'}</td>
                <td className="end">
                  <IconButton label={`Deployments of ${p.name}`} onClick={() => setOpen(p)}><List size={15} /></IconButton>
                  <IconButton label={`Delete preview ${p.name}`} danger disabled={remove.isPending} onClick={async () => {
                    if (await ask({ title: `Delete the preview ${p.name}?`, body: `Its addresses stop working at once, and all its deployments are deleted, with the data of Durable Objects that belong to it. What is live and the branch in your repository stay.${p.git?.auto_build ? ' The next push to the branch makes a new preview.' : ''} This cannot be undone.`, action: 'Delete preview' })) remove.mutate(p);
                  }}><Trash2 size={14} /></IconButton>
                </td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Async>
      {rows.length > 0 && <div className="table-foot"><span>Everyone who knows an address can open it, unless previews are behind a sign-in under Domains. When there are too many, Cloudflare deletes the ones that were not deployed for the longest time.</span></div>}
      {open && <PreviewDialog base={base} builds={builds} preview={rows.find((r) => r.id === open.id) ?? open} refresh={['worker-preview-builds', account.id, tag]} onClose={() => setOpen(null)} />}
    </Card>
  );
}

interface PreviewDeployment {
  id: string;
  created_on: string;
  urls?: string[] | null;
  annotations?: Record<string, string | undefined> | null;
}

function PreviewDialog({ base, builds, preview, refresh, onClose }: { base: string; builds: string; preview: Row; refresh: string[]; onClose: () => void }) {
  const query = useApi(['worker-preview-deployments', preview.id], () => get<PreviewDeployment[]>(`${base}/${enc(preview.id)}/deployments`, { per_page: 50 }));
  const { git } = preview;
  const change = useAction((next: Partial<PreviewBuild>) => call({ method: 'PATCH', path: `${builds}/${enc(preview.id)}`, body: next }), { success: 'Preview saved', refresh: [refresh], needs: 'Workers CI' });
  return (
    <Dialog wide title={`Preview ${preview.name}`} onClose={onClose} footer={<Button onClick={onClose}>Close</Button>}>
      {preview.urls?.map((url) => <div key={url} className="inset row"><button type="button" className="link mono break grow" style={{ textAlign: 'left' }} onClick={() => bridge.openExternal(url)}>{short(url)} <ExternalLink size={12} /></button><CopyButton text={url} label="Copy address" /></div>)}
      {git && (
        <div>
          <div className="setting flat"><div className="grow"><h3>Build after every push</h3><p>To the branch <span className="mono break">{git.branch}</span></p></div><Switch label="Build after every push" checked={!!git.auto_build} disabled={change.isPending} onChange={(auto_build) => change.mutate({ auto_build })} /></div>
          <div className="setting flat"><div className="grow"><h3>Delete with the branch</h3><p>When the branch is deleted in the repository, the preview goes too</p></div><Switch label="Delete with the branch" checked={!!git.auto_delete} disabled={change.isPending} onChange={(auto_delete) => change.mutate({ auto_delete })} /></div>
        </div>
      )}
      <Async query={query} rows={3} bare needs={NEEDS}>
        {(list) => !list.length ? <Empty title="Never deployed">This preview has no deployment yet.</Empty> : (
          <div className="table-wrap"><table>
            <thead><tr><th>Deployment</th><th>Commit</th><th>Made</th><th><span className="sr">Actions</span></th></tr></thead>
            <tbody>{list.map((d) => {
              const a = d.annotations ?? {}, commit = a['workers/commit_sha']?.slice(0, 7), pull = a['workers/pull_request_number'];
              return (
                <tr key={d.id}>
                  <td><div className="cell" title={a['workers/message']}>{a['workers/message']?.split('\n')[0] || <span className="mono">{d.id.slice(0, 8)}</span>}</div>{pull && <div className="faint cell">Pull request {pull}{a['workers/pull_request_title'] && `, ${a['workers/pull_request_title']}`}</div>}</td>
                  <td className="mono">{commit ?? dash}</td>
                  <td className="muted" title={dateTime(d.created_on)}>{ago(d.created_on)}</td>
                  <td className="end">{d.urls?.[0] && <IconButton label={`Open deployment ${d.id.slice(0, 8)}`} onClick={() => bridge.openExternal(d.urls![0])}><ExternalLink size={14} /></IconButton>}</td>
                </tr>
              );
            })}</tbody>
          </table></div>
        )}
      </Async>
    </Dialog>
  );
}
