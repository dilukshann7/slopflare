import { useAccount } from '../lib/account';
import { call, get, useAction } from '../lib/api';
import { changeBindings, changedElsewhere, lostBindings, type Binding } from '../lib/worker';
import { runtimeChangedElsewhere, runtimeIgnored, type Runtime } from '../lib/worker-settings';
import { checkLive } from './worker-editor';

export interface WorkerSettingsData extends Runtime {
  bindings?: Binding[];
}

export interface Change {
  /** Bindings that are added or replaced. */
  save?: Binding[];
  /** Name of a binding that is deleted. */
  remove?: string;
  /** The bindings of these names, as they were on screen. */
  old?: Binding[];
  runtime?: Runtime;
  /** The runtime as it was on screen. */
  seen?: Runtime;
  /** Goes into the history of the Worker. */
  message: string;
  done: string;
}

export const refreshAfterDeploy = (accountId: string, name: string) => [['worker-deployments', accountId, name], ['worker-versions', accountId, name], ['worker-live', accountId, name], ['worker-settings', accountId, name], ['workers', accountId]];

/**
 * Changes settings of a Worker, which puts a new version live at once. Everything that is not named stays:
 * the change starts from what Cloudflare has now, and stops if that is not what the person has seen.
 */
export function useSettingsChange(path: string, name: string, options: { inline?: boolean; /** Without a notice, as one step of several. */ quiet?: boolean; onDone?: (change: Change) => void } = {}) {
  const account = useAccount();
  return useAction(async ({ save = [], remove, old = [], runtime, seen, message }: Change) => {
    const [now, unsafe] = await Promise.all([get<WorkerSettingsData>(`${path}/settings`), checkLive(path)]);
    if (unsafe) throw new Error(`${unsafe} Deploy or roll back first, then change settings.`);
    const named = (list: Binding[] | undefined, target: string) => list?.find((b) => b.name === target);
    for (const target of [...save.map((b) => b.name), ...(remove ? [remove] : [])]) {
      const problem = changedElsewhere(target, named(old, target), named(now.bindings, target));
      if (problem) throw new Error(problem);
    }
    const moved = runtime && runtimeChangedElsewhere(runtime, seen, now);
    if (moved) throw new Error(moved);
    const bindings = changeBindings(now.bindings ?? [], { save, remove });
    const res = await call<WorkerSettingsData>({ method: 'PATCH', path: `${path}/settings`, form: { settings: JSON.stringify({ bindings, ...runtime, annotations: { 'workers/message': message } }) } });
    const after = res.result?.bindings ? res.result : await get<WorkerSettingsData>(`${path}/settings`);
    const lost = lostBindings(bindings, after.bindings ?? []);
    if (lost.length) throw new Error(`Cloudflare saved this but dropped ${lost.join(', ')}. Roll back under Deployments to get ${lost.length === 1 ? 'it' : 'them'} back.`);
    const ignored = runtime && runtimeIgnored(runtime, after);
    if (ignored) throw new Error(ignored);
  }, { success: options.quiet ? undefined : (c) => c.done, refresh: refreshAfterDeploy(account.id, name), needs: 'Workers Scripts', inline: options.inline, onDone: options.onDone });
}
