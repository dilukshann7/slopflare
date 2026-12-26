import { ArrowUpRight, Info } from 'lucide-react';
import type { ReactNode } from 'react';
import { agentDataset, keptHere, type Tracing } from '../lib/agents';
import { useAccount } from '../lib/account';
import { bridge, get, useApi } from '../lib/api';
import { go } from '../lib/route';
import { Button, Empty } from '../ui/kit';

export const READ = 'Workers Observability Read', WRITE = 'Workers Observability';
export const agentsPath = (account: string) => `/accounts/${account}/observability/agents`;
export const GUIDE = 'https://developers.cloudflare.com/agents/runtime/observability/tracing/';
export const DASHBOARD = 'https://dash.cloudflare.com/?to=/:account/agents', SETTINGS = 'https://dash.cloudflare.com/?to=/:account/observability/settings';

export const configKey = (account: string) => ['observability-config', account];
export const loadConfig = async (account: string) => (await get<{ datasets?: Tracing[] } | null>(`/accounts/${account}/observability/config`))?.datasets ?? [];
/** Whether Cloudflare writes down what agents do. */
export function useTracing() {
  const account = useAccount(), config = useApi(configKey(account.id), () => loadConfig(account.id));
  const names = useApi(['observability-datasets', account.id], async () => ((await get<{ datasets?: { name: string }[] } | null>(`/accounts/${account.id}/observability/datasets`))?.datasets ?? []).map((d) => d.name));
  const dataset = names.data ? agentDataset(names.data) : undefined, now = dataset ? config.data?.find((d) => d.dataset === dataset) : undefined;
  return { config, names, dataset, now, /** Undefined while it is not known. */ on: dataset && config.data ? !!now?.enabled : undefined };
}

/** Why there is nothing to see, and what helps. */
export function NoAgents({ what, narrowed }: { what: string; narrowed?: boolean }) {
  const { on, now } = useTracing();
  if (narrowed) return <Empty title="Nothing matches">Try a longer period or take out a filter.</Empty>;
  if (on === false) return <Empty title="Cloudflare does not record your agents" action={<Button kind="primary" onClick={() => go('agents', 'recording')}>Set up recording</Button>}>Once it does, you see every run here: which model was asked, which tools were used, how long it took and what was said.</Empty>;
  if (on && !keptHere(now)) return <Empty title="Recorded somewhere else" action={<Button onClick={() => go('agents', 'recording')}>Show recording</Button>}>What your agents do goes only to a destination of yours, so Cloudflare has nothing to show.</Empty>;
  return <Empty title={`No ${what} in this period`} action={<Button onClick={() => bridge.openExternal(GUIDE)}><ArrowUpRight size={14} /> How to connect an agent</Button>}>New ones appear a few minutes after they happened. The Worker of the agent has to send them, which takes one binding and one line of code.</Empty>;
}

export const Hint = ({ children }: { children: ReactNode }) => <div className="note-box"><Info size={16} /><div>{children}</div></div>;
