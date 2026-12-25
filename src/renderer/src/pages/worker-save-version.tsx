import { ExternalLink } from 'lucide-react';
import { useState } from 'react';
import { useAccount } from '../lib/account';
import { bridge, call, enc, get, useAction } from '../lib/api';
import { capital, hasCode, noteProblem, versionName, versionPatch, versionsOf, type VersionDetail } from '../lib/releases';
import { go } from '../lib/route';
import { lostBindings, type Source } from '../lib/worker';
import { ask, Button, CopyButton, Dialog, Field, FormError } from '../ui/kit';

/** Where Cloudflare's newer API keeps the versions of a Worker, with their code. */
export const versionsPath = (accountId: string, name: string) => `/accounts/${accountId}/workers/workers/${enc(name)}/versions`;
/** What shows versions, besides the deployments themselves. */
export const versionKeys = (accountId: string, name: string) => [['worker-versions', accountId, name], ['worker-live', accountId, name]];

/** Uploads what is in the editor as a new version that gets no traffic. */
export function SaveVersion({ name, source, edits, onSaved, onClose }: { name: string; source: Source; edits: Record<string, string>; /** Gets what was sent as well, because the editor can hold something else by then. */ onSaved: (name: string, edits: Record<string, string>) => void; onClose: () => void }) {
  const account = useAccount();
  const base = versionsPath(account.id, name);
  const [message, setMessage] = useState('');
  const [tag, setTag] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [made, setMade] = useState<{ version: VersionDetail; warnings: string[] } | null>(null);
  const save = useAction(async () => {
    const latest = await get<VersionDetail>(`${base}/latest`, { include: 'modules,sourcemaps' });
    if (!hasCode(latest, source) && !(await ask({
      title: 'The newest version has other code',
      body: `${capital(versionName(latest.id, [latest]))} is not the code you started from. Your version has your code, together with the variables, bindings and static files of ${versionName(latest.id, [latest])}, which itself stays as it is.`,
      action: 'Save my version', safe: true,
    }))) return;
    const version = await call<VersionDetail>({ method: 'PATCH', path: `${base}/latest`, body: versionPatch(latest, source, edits, { message, tag }) }).then((r) => r.result!);
    const lost = lostBindings(latest.bindings ?? [], version.bindings ?? []);
    setMade({
      version,
      warnings: [
        ...((version.number ?? 0) > (latest.number ?? Infinity) + 1 ? ['Somebody saved another version at the same moment, and this one took over its settings. Compare the two before you use it.'] : []),
        ...(lost.length ? [`Cloudflare left out ${lost.join(', ')}. Do not send traffic to this version.`] : []),
        ...(latest.assets && !version.assets ? ['Cloudflare left out the static files. Do not send traffic to this version.'] : []),
      ],
    });
    onSaved(versionName(version.id, [version]), edits);
  }, { refresh: versionKeys(account.id, name), needs: 'Workers Scripts', inline: true });
  const problem = noteProblem(message, tag), busy = save.isPending;

  if (made) {
    const url = versionsOf([made.version], [made.version])[0].url;
    return (
      <Dialog title={`${capital(versionName(made.version.id, [made.version]))} is saved`} onClose={onClose} footer={<><Button onClick={onClose}>Close</Button><Button kind="primary" onClick={() => { onClose(); go('workers', name, 'deployments'); }}>Go to deployments</Button></>}>
        <p>It gets no traffic yet. Under Deployments you can send a part of the requests to it, or all of them.</p>
        {url ? (
          <div className="inset row between">
            <div className="grow"><p className="small muted">Public address of this version</p><button type="button" className="link go break" onClick={() => bridge.openExternal(url)}>{url.replace('https://', '')} <ExternalLink size={12} /></button></div>
            <CopyButton text={url} label="Copy address" />
          </div>
        ) : <p className="muted small">This version has no address of its own. Workers with Durable Objects never have one. For others, turn on Preview addresses under Settings.</p>}
        {url && <p className="muted small">It works with the live data and secrets of this Worker, and everyone who has the address can open it.</p>}
        {made.warnings.map((text) => <p key={text} role="alert" className="form-error">{text}</p>)}
      </Dialog>
    );
  }
  return (
    <Dialog
      title="Save as a version"
      stay={busy}
      onClose={() => { if (!busy) onClose(); }}
      onSubmit={() => { setAttempt((n) => n + 1); if (!problem && !busy) save.mutate(); }}
      footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={busy}>Save version</Button></>}
    >
      <p>Your code is stored on Cloudflare as a new version of {name}. The live site does not change. Variables, secrets, bindings and static files are taken over from the newest version.</p>
      <Field label="Message" hint="Optional. Says what is new, for the list of versions."><input value={message} onChange={(e) => setMessage(e.target.value)} /></Field>
      <Field label="Tag" hint="Optional. A short name, such as v2.4.0."><input className="mono" value={tag} spellCheck={false} onChange={(e) => setTag(e.target.value)} /></Field>
      <FormError error={(attempt > 0 && problem) || save.error} attempt={attempt} />
    </Dialog>
  );
}
