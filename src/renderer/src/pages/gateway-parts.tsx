import { TriangleAlert } from 'lucide-react';
import { useState, type ComponentProps, type ReactNode } from 'react';
import { SECTIONS } from '../data/resources';
import { useAccount } from '../lib/account';
import { call, enc, explain, getAll, graphql, useApi } from '../lib/api';
import { listAt, stepsOf, type Route, type Step } from '../lib/gateway-routes';
import type { CustomProvider } from '../lib/gateway-rules';
import { usePins, type Pin } from '../lib/pins';
import { go } from '../lib/route';
import { Button, Dialog, FormError } from '../ui/kit';
import { useResource } from '../ui/resource';
import { SuggestInput } from '../ui/suggest-input';
import { NEEDS } from './gateway-data';

/** A setting with its state in words, and the way to change it at the right. */
export const Line = ({ title, children, control }: { title: ReactNode; children?: ReactNode; control?: ReactNode }) => <div className="setting"><div className="grow"><h3>{title}</h3><div className="muted small">{children}</div></div>{control}</div>;

/** What a change does, one sentence below the other. */
export const Effects = ({ lines, children }: { lines: string[]; children?: ReactNode }) => (
  <div className="stack tight">{lines.length > 1 ? <ul className="gw-effects">{lines.map((l) => <li key={l}>{l}</li>)}</ul> : lines[0] && <p>{lines[0]}</p>}{children}</div>
);

export type What = 'provider_configs' | 'policies' | 'policy_drafts' | 'model_aliases' | 'custom-domains';
/** What belongs to a gateway beside its settings. */
export function useOf<T>(gateway: string, what: What, read?: (row: T) => T) {
  const account = useAccount(), path = `/accounts/${account.id}/ai-gateway/gateways/${enc(gateway)}/${what}`, key = [`ai-gateway-${what}`, account.id, gateway];
  return { path, key, query: useApi(key, async () => { const rows = await getAll<T>(path, {}, 100); return read ? rows.map(read) : rows; }) };
}

/** These lists are inside of another object, so they are read page by page here. */
export async function listAll<T>(path: string, name: string): Promise<T[]> {
  const all: T[] = [];
  for (let page = 1; page <= 10; page++) {
    const rows = listAt<T>((await call({ path, query: { page, per_page: 100 } })).result, name);
    all.push(...rows);
    if (rows.length < 100) break;
  }
  return all;
}
export function useRoutes(gateway: string) {
  const account = useAccount(), path = `/accounts/${account.id}/ai-gateway/gateways/${enc(gateway)}/routes`, key = ['ai-gateway-routes', account.id, gateway];
  return { path, key, query: useApi(key, () => listAll<Route>(path, 'routes')) };
}
/** The steps that are live. */
export function liveSteps(route: Route): Step[] { try { return stepsOf(route.elements?.length ? route.elements : route.version?.data); } catch { return []; } }

export const NeedsToken = ({ gateway }: { gateway: string }) => (
  <div className="note-box gw-note gw-alert"><TriangleAlert size={16} /><div className="grow">Dynamic routes need a gateway that asks for a Cloudflare token. This one does not, so requests to them can fail.</div><Button onClick={() => go('ai-gateway', 'ai-gateway', gateway, 'settings')}>Open settings</Button></div>
);

export const PROVIDER_LIST = SECTIONS['ai-gateway'][1];
/** Providers of the account's own. Only for names and choices, so nothing is said if they cannot be loaded. */
export const useCustomProviders = () => (useResource(PROVIDER_LIST).query.data?.rows ?? []) as CustomProvider[];

/** Models that an app could ask for: those that were used lately, then the catalog of Cloudflare. */
export function useModels(): string[] {
  const account = useAccount();
  const { data } = useApi(['ai-gateway-models', account.id], async () => {
    const [used, catalog] = await Promise.all([
      graphql<{ viewer: { accounts: { models: { dimensions: { provider: string; model: string } }[] }[] } }>(
        `query GatewayModels($account: string!, $since: Time!) {
          viewer { accounts(filter: { accountTag: $account }) { models: aiGatewayRequestsAdaptiveGroups(limit: 200, filter: { datetime_geq: $since }, orderBy: [count_DESC]) { count dimensions { provider model } } } }
        }`,
        { account: account.id, since: new Date(Date.now() - 30 * 86_400_000).toISOString() },
      ).then((d) => (d.viewer.accounts[0]?.models ?? []).map(({ dimensions: { provider, model } }) => (!model || !provider ? '' : model.startsWith('@') || model.startsWith(`${provider}/`) ? model : `${provider}/${model}`))).catch(() => []),
      getAll<{ model_id: string }>(`/accounts/${account.id}/ai/models`, {}, 100, 1000).then((list) => list.map((m) => m.model_id)).catch(() => []),
    ]);
    return [...new Set([...used, ...catalog].filter(Boolean))];
  });
  return data ?? [];
}
/** A field for a model, with those that the account can use. */
export const ModelInput = (props: Omit<ComponentProps<typeof SuggestInput>, 'options'>) => <SuggestInput {...props} options={useModels()} />;

/** The pin of a row in a tab, which opens that row. */
export function useRowPin(gateway: string, tab: string, list: string, kind: string) {
  const account = useAccount(), pins = usePins(account.id);
  return (name: string, id: string): { pin: Pin; pins: typeof pins } => ({ pin: { name, to: ['ai-gateway', 'ai-gateway', gateway, tab], note: kind, row: { list, id } }, pins });
}

/** A window with a form. `onSave` throws an explanation, or answers false if somebody did not want it after all. */
export function SaveDialog({ title, action = 'Save', wide, left, disabled, needs = NEEDS, onSave, onClose, children }: { title: string; action?: string; wide?: boolean; left?: ReactNode; disabled?: boolean; needs?: string; onSave: () => Promise<unknown>; onClose: () => void; children: ReactNode }) {
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (busy || disabled) return;
    setAttempt((n) => n + 1);
    setError('');
    setBusy(true);
    try {
      if ((await onSave()) !== false) onClose();
    } catch (e) {
      setError(explain(e, needs));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog wide={wide} title={title} stay={busy} onClose={() => { if (!busy) onClose(); }} onSubmit={submit} footer={<>{left && <span className="left">{left}</span>}<Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={busy} disabled={disabled}>{action}</Button></>}>
      {children}
      <FormError error={error} attempt={attempt} />
    </Dialog>
  );
}
