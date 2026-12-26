import { useState } from 'react';
import { useAccount } from '../lib/account';
import { call, get, useAction } from '../lib/api';
import { changedElsewhere, type Binding } from '../lib/worker';
import { envLines, secretsBody, textBindings } from '../lib/worker-settings';
import { Button, Dialog, Field, FormError } from '../ui/kit';
import { refreshAfterDeploy, useSettingsChange, type WorkerSettingsData } from './worker-change';

const count = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** Saves a whole .env file at once: all secrets in one request, and all readable variables in another. */
export function EnvDialog({ path, name, bindings, onClose }: { path: string; name: string; bindings: Binding[]; onClose: () => void }) {
  const account = useAccount();
  const [text, setText] = useState('');
  const [chosen, setChosen] = useState<ReadonlyMap<string, 'text' | 'secret'>>(new Map());
  // What was there when the window opened, or was saved from it, and not what somebody else has changed since.
  const [seen, setSeen] = useState(bindings);
  const { lines, bad } = envLines(text, chosen, seen);
  const secrets = lines.filter((l) => l.kind === 'secret'), readable = lines.filter((l) => l.kind === 'text' && !l.same), saved = secrets.length + readable.length;
  const replaced = lines.filter((l) => l.old && !l.problem), broken = lines.filter((l) => l.problem);
  const variables = useSettingsChange(path, name, { inline: true, quiet: true });
  const save = useAction(async () => {
    // Variables go first: if a check stops them, nothing was saved yet.
    if (readable.length) {
      const next = textBindings(lines);
      await variables.mutateAsync({ save: next, old: readable.flatMap((l) => l.old ?? []), message: `Set ${readable.map((l) => l.name).join(', ')}`.slice(0, 900), done: '' });
      setSeen([...seen.filter((b) => !next.some((n) => n.name === b.name)), ...next]);
    }
    if (!secrets.length) return;
    try {
      const now = await get<WorkerSettingsData>(`${path}/settings`);
      for (const { name: target, old } of secrets) {
        const problem = changedElsewhere(target, old, now.bindings?.find((b) => b.name === target));
        if (problem) throw new Error(problem);
      }
      await call({ method: 'PATCH', path: `${path}/secrets-bulk`, body: secretsBody(lines) });
    } catch (e) {
      throw readable.length ? new Error(`The ${readable.length === 1 ? 'variable was' : 'variables were'} saved, but not the ${secrets.length === 1 ? 'secret' : 'secrets'}. ${(e as Error).message}`, { cause: e }) : e;
    }
  }, { success: `${count(saved, 'value')} saved`, refresh: refreshAfterDeploy(account.id, name), needs: 'Workers Scripts', inline: true, onDone: onClose });
  const ready = saved > 0 && !bad.length && !broken.length;
  const turn = (target: string, secret: boolean) => setChosen((now) => new Map(now).set(target, secret ? 'secret' : 'text'));
  return (
    <Dialog wide title="Paste a .env file" stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={() => ready && save.mutate()} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending} disabled={!ready}>{saved ? `Save ${count(saved, 'value')}` : 'Save values'}</Button></>}>
      <Field label="Lines like NAME=value"><textarea rows={7} className="mono" value={text} spellCheck={false} autoComplete="off" onChange={(e) => setText(e.target.value)} /></Field>
      {bad.length > 0 && <p role="alert" className="s-bad break">These lines are not variables: {bad.slice(0, 4).join(', ')}</p>}
      {lines.length > 0 && (
        <>
          <table className="ws-env">
            <thead><tr><th>Name</th><th>What happens</th><th>Secret</th></tr></thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.name}>
                  <td className="mono"><div className="cell" title={l.name}>{l.name}</div></td>
                  <td>{l.problem ? <span className="wk-bad">{l.problem}</span> : <span className="muted">{l.same ? 'Unchanged' : l.old ? 'Replaces the value it has now' : 'New'}</span>}</td>
                  <td><input type="checkbox" aria-label={`${l.name} is a secret`} checked={l.kind === 'secret'} onChange={(e) => turn(l.name, e.target.checked)} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted small">Nobody can view a secret after saving, not even you. Everything else can be read by everyone with access to this account.{replaced.some((l) => l.kind === 'secret') && ' The earlier value of a secret that is replaced cannot be restored.'} {secrets.length > 0 && readable.length > 0 ? 'Saving deploys the Worker twice, once for each kind.' : 'Saving deploys the Worker again.'} Other variables and secrets stay as they are.</p>
        </>
      )}
      <FormError error={save.error} attempt={save.submittedAt} />
    </Dialog>
  );
}
