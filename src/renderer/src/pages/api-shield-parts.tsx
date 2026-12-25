import { ArrowUpRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { NEEDS } from '../data/api-shield';
import { bridge, call, CfError, get, getAll, useApi } from '../lib/api';
import { ANSWERS, identity, type Answer, type Checks, type Endpoint, type Identifier, type Operation } from '../lib/api-shield';
import type { Zone } from '../lib/types';
import { ask, Button, Card, Empty } from '../ui/kit';
import './api-shield.css';

export const base = (zone: Zone) => `/zones/${zone.id}/api_gateway`;
export const checksPath = (zone: Zone) => `/zones/${zone.id}/schema_validation/settings`;
export const keyOf = (zone: Zone, ...more: string[]) => ['api-shield', zone.id, ...more];
export const EDIT = `${NEEDS} Write`;

export const Dashboard = ({ zone, page = 'security/web-assets', children }: { zone: Zone; page?: string; children: ReactNode }) => <Button onClick={() => bridge.openExternal(`https://dash.cloudflare.com/${zone.account.id}/${zone.name}/${page}`)}><ArrowUpRight size={14} /> {children}</Button>;

/** Endpoints that are loaded at most. */
export const MAX = 1000;
export const useOperations = (zone: Zone) => useApi(keyOf(zone, 'operations'), () => getAll<Operation>(`${base(zone)}/operations`, { feature: 'schema_info', order: 'endpoint', direction: 'asc' }, 50, MAX));
export const useChecks = (zone: Zone) => useApi(keyOf(zone, 'checks'), () => get<Checks>(checksPath(zone)));
/** The endpoints that have an action of their own. */
export const useOwnAnswers = (zone: Zone) => useApi(keyOf(zone, 'own'), async () => new Map((await getAll<{ operation_id: string; mitigation_action: Answer | null }>(`${checksPath(zone)}/operations`)).flatMap((o): [string, Answer][] => (o.mitigation_action ? [[o.operation_id, o.mitigation_action]] : []))));

const sessionsPath = (zone: Zone) => `${base(zone)}/configuration`;
export const loadSessions = (zone: Zone) => get<{ auth_id_characteristics?: Identifier[] | null } | null>(sessionsPath(zone)).then((c) => c?.auth_id_characteristics ?? []);
export const saveSessions = (zone: Zone, all: Identifier[]) => call({ method: 'PUT', path: sessionsPath(zone), body: { auth_id_characteristics: all } });
export const useSessions = (zone: Zone) => useApi(keyOf(zone, 'sessions'), () => loadSessions(zone));

/** Endpoints in one request. Cloudflare may limit this, and does not say where. */
const AT_ONCE = 20;
export const inParts = <T,>(items: T[], size = AT_ONCE): T[][] => Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));

/** Saves endpoints. Cloudflare keeps those that it has already. */
export async function saveEndpoints(zone: Zone, list: Endpoint[]) {
  for (const some of inParts(list)) await call({ method: 'POST', path: `${base(zone)}/operations`, body: some.map(({ method, host, endpoint }) => ({ method, host, endpoint })) });
}

export const many = (n: number, what = 'endpoint') => (n === 1 ? `1 ${what}` : `${n.toLocaleString('en-US')} ${what}s`);
export const EndpointList = ({ list }: { list: Endpoint[] }) => <>{list.slice(0, 6).map((o) => <div key={identity(o)} className="mono">{o.method} {o.host}{o.endpoint}</div>)}{list.length > 6 && <div>and {(list.length - 6).toLocaleString('en-US')} more</div>}</>;

/** Cloudflare's documentation lists logging only for Enterprise plans. */
export const answers = (zone: Zone) => (Object.entries(ANSWERS) as [Answer, string][]).map(([id, label]): [Answer, string] => [id, id === 'log' && !/enterprise/i.test(zone.plan.name) ? 'Log (Enterprise plan)' : label]);

/** Asks before requests are refused, or before they are let through again. `from` are the actions so far. */
export async function askAnswer(where: string, from: Answer[], to: Answer): Promise<boolean> {
  if (to === 'block' && from.some((a) => a !== 'block')) {
    return ask({ title: `Block requests to ${where}?`, body: 'Cloudflare refuses every request that does not fit the schema, so it never reaches your server. An app that sends something the schema leaves out stops working, also if only the schema is out of date.', action: 'Block requests' });
  }
  return to === 'block' || !from.includes('block') || ask({ title: `Stop blocking requests to ${where}?`, body: `Requests that do not fit the schema reach your server again${to === 'log' ? ', and are only logged' : ''}.`, action: 'Stop blocking' });
}

/**
 * Whether Cloudflare refused because the domain does not have the add-on. The code for this is not
 * documented, so it is every refusal that is not about the token.
 */
export const withoutAddOn = (error: Error | null) => error instanceof CfError && !error.rejected && error.status >= 400 && error.status < 500 && ![404, 429].includes(error.status) && !error.errors.some((e) => e.code === 10000 || e.code === 9109);

/** In place of a part that belongs to the paid add-on. */
export function AddOn({ zone, title, error, children }: { zone: Zone; title: string; error: Error; children: ReactNode }) {
  return (
    <Card>
      <Empty title={title} action={<Dashboard zone={zone}>Open API Shield in the dashboard</Dashboard>}>
        {children} This is part of API Shield, a paid add-on for Enterprise plans. Cloudflare answered: {error.message}
      </Empty>
    </Card>
  );
}
