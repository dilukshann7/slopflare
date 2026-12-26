import { Info } from 'lucide-react';
import type { ReactNode } from 'react';
import { SECTIONS } from '../data/resources';
import { useAccount } from '../lib/account';
import { call, enc, get, graphql, useAction, useApi } from '../lib/api';
import type { Filter } from '../lib/filters';
import { withSettings, type Gateway, type Sums } from '../lib/gateway';
import { useKept } from '../lib/kept';
import { rangeOf, type RangeId } from '../lib/ranges';
import type { Row } from '../lib/resource';
import { ask, Button } from '../ui/kit';

/** What every tab of a gateway gets. */
export interface GatewayTabProps {
  gateway: Gateway;
  /** What stands behind the tab in the address. */
  sub?: string;
  /** What is chosen in the header, for tabs with `ranges`. */
  range: RangeId;
}

export const LIST = SECTIONS['ai-gateway'][0];
export const NEEDS = 'AI Gateway';
export const FIGURES_NEED = 'Account Analytics Read';
export const SUMS = 'count sum { cost tokensIn tokensOut cachedRequests erroredRequests }';
export const SAMPLED = 'Cloudflare works these figures out from a sample of the requests, and costs from public prices, so they are estimates.';

const pathOf = (account: string, id: string) => `/accounts/${account}/ai-gateway/gateways/${enc(id)}`;
export function useGateway(id: string) {
  const account = useAccount(), path = pathOf(account.id, id), key = ['ai-gateway', account.id, id];
  return { path, key, listKey: ['resource', `/accounts/${account.id}/ai-gateway/gateways`], query: useApi(key, () => get<Gateway>(path)) };
}

interface Change {
  change: Row;
  done?: string;
  /** The gateway as the form showed it. What was changed elsewhere since then is not overwritten. */
  seen?: Gateway;
}
/** Changes some settings. All others are read again right before and sent back, because Cloudflare replaces the whole gateway. */
export function useSettings(id: string, inline = false) {
  const account = useAccount(), path = pathOf(account.id, id);
  return useAction(async ({ change, seen }: Change) => {
    const now = await get<Gateway>(path);
    if (seen && Object.keys(change).some((name) => JSON.stringify(seen[name] ?? null) !== JSON.stringify(now[name] ?? null))) throw new Error(`This was changed elsewhere ${inline ? 'after you opened it, so nothing was saved. Close this window and open it again, so that the other change is not lost.' : 'in the meantime, so nothing was saved. It is loaded again, so look at it first.'}`);
    return call({ method: 'PUT', path, body: withSettings(now, change, LIST.edit!) });
  }, { success: (v) => v.done ?? 'Changes saved', refresh: [['ai-gateway', account.id, id], ['resource', `/accounts/${account.id}/ai-gateway/gateways`]], needs: NEEDS, inline });
}

/** The chosen time is the same for the list and all gateways, until the app is closed. */
export function useGatewayRange(): readonly [RangeId, (id: RangeId) => void] {
  const [id, change] = useKept<RangeId>(['ai-gateway-range'], '7d');
  return [id, (next) => change(() => next)];
}
/** Filters of the analytics stay on other tabs, and the overview can set them. */
export function useGatewayFilters(gateway: string): readonly [Filter[], (list: Filter[]) => void] {
  const [list, change] = useKept<Filter[]>(['ai-gateway-filters', gateway], []);
  return [list, (next) => change(() => next)];
}

export interface Named extends Sums { dimensions: { gateway: string; provider: string; model: string } }
interface ListFigures {
  now: Sums[];
  before: Sums[];
  gateways: Named[];
  models: Named[];
}
/** Figures of all gateways. The totals are asked for by themselves, so they are right even if there are very many models. */
export function useListFigures() {
  const account = useAccount(), [id] = useGatewayRange();
  return useApi(['ai-gateway-figures', account.id, id], async () => {
    const range = rangeOf(id);
    const data = await graphql<{ viewer: { accounts: ListFigures[] } }>(
      `query GatewayList($account: string!, $since: Time!, $until: Time!, $before: Time!) {
        viewer {
          accounts(filter: { accountTag: $account }) {
            now: aiGatewayRequestsAdaptiveGroups(limit: 1, filter: { datetime_geq: $since, datetime_leq: $until }) { ${SUMS} }
            before: aiGatewayRequestsAdaptiveGroups(limit: 1, filter: { datetime_geq: $before, datetime_lt: $since }) { ${SUMS} }
            gateways: aiGatewayRequestsAdaptiveGroups(limit: 1000, filter: { datetime_geq: $since, datetime_leq: $until }, orderBy: [count_DESC]) { ${SUMS} dimensions { gateway } }
            models: aiGatewayRequestsAdaptiveGroups(limit: 1000, filter: { datetime_geq: $since, datetime_leq: $until }, orderBy: [count_DESC]) { ${SUMS} dimensions { provider model } }
          }
        }
      }`,
      { account: account.id, since: range.since, until: range.until, before: range.before },
    );
    return { range, ...data.viewer.accounts[0] };
  }, { keep: true });
}

/** Asks first, because prompts of customers are stored from then on. */
export function useTurnOnLogs(id: string) {
  const save = useSettings(id);
  const turnOn = async () => {
    if (await ask({ title: 'Turn on logs?', body: 'Cloudflare stores new requests of this gateway, with the prompts and answers in them. Everybody who can read this gateway in your account can read them. Storage counts towards your plan.', action: 'Turn on logs', safe: true })) save.mutate({ change: { collect_logs: true }, done: 'Logs are on for new requests' });
  };
  return { turnOn, busy: save.isPending };
}

export function LogsOff({ gateway, children }: { gateway: Gateway; children?: ReactNode }) {
  const { turnOn, busy } = useTurnOnLogs(gateway.id);
  return (
    <div className="note-box gw-note">
      <Info size={16} />
      <div className="grow">{children ?? 'This gateway keeps no logs. The figures are complete, but you cannot open single requests.'}</div>
      <Button busy={busy} onClick={turnOn}>Turn on logs</Button>
    </div>
  );
}
