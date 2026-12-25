import type { PagesDeployment } from '../lib/types';
import { dateTime } from '../lib/format';
import { bridge } from '../lib/api';
import { buildTook, skipReason, startedBy, steps } from '../lib/pages-settings';
import { Badge, CopyButton } from '../ui/kit';
import './worker-settings.css';

/** What a deployment says about itself: where it came from, where it can be opened, and how long each step took. */
export function DeploymentDetails({ deployment: d, subject }: { deployment: PagesDeployment; subject: string }) {
  const meta = d.deployment_trigger?.metadata, list = steps(d), skipped = skipReason(d), took = buildTook(d);
  return (
    <>
      <dl className="kv-list s-facts">
        <dt>Commit</dt><dd className="break">{subject}{meta?.commit_hash && <span className="mono faint"> {meta.commit_hash.slice(0, 7)}</span>}{meta?.commit_dirty && <span className="muted"> with changes that were not committed</span>}</dd>
        <dt>Started by</dt><dd>{startedBy(d)}, <span title={dateTime(d.created_on)}>{dateTime(d.created_on)}</span></dd>
        {skipped ? <><dt>Not built</dt><dd>{skipped}</dd></> : took && <><dt>Took</dt><dd>{took}</dd></>}
        {typeof d.uses_functions === 'boolean' && <><dt>Functions</dt><dd>{d.uses_functions ? 'Yes' : 'None, only static files'}</dd></>}
        {[d.url, ...(d.aliases ?? [])].map((u, i) => <div key={u} style={{ display: 'contents' }}><dt>{i ? '' : 'Addresses'}</dt><dd className="row"><button type="button" className="link mono break" onClick={() => bridge.openExternal(u)}>{u.replace('https://', '')}</button><CopyButton text={u} label="Copy address" /></dd></div>)}
      </dl>
      {list.length > 0 && !skipped && (
        <ol className="ws-steps" aria-label="Steps">
          {list.map((s) => <li key={s.name} title={s.at}><span>{s.name}</span><Badge status={s.status} label={s.state} /><small>{s.took ?? ''}</small></li>)}
        </ol>
      )}
    </>
  );
}
