import { ArrowRightLeft } from 'lucide-react';
import { useMemo, type ReactNode } from 'react';
import { useAccount } from '../lib/account';
import { call, enc, get, useAction, useApi } from '../lib/api';
import { AVAILABILITY, meshName, type MeshConfig, type MeshHost } from '../lib/mesh';
import type { Resource } from '../lib/resource';
import { ask, Async, Button, Card, Switch } from '../ui/kit';
import { ResourceCard } from '../ui/resource';
import { Setting } from './media-parts';

const NEEDS = 'Cloudflare One Connectors';
const pathOf = (account: string, id: string) => `/accounts/${account}/warp_connector/${enc(id)}`;

/** Lets another server of the node take over, for example before the first one is restarted. */
export function TakeOver({ id, host, name }: { id: string; host: MeshHost; name: string }) {
  const account = useAccount();
  const run = useAction(() => call({ method: 'PUT', path: `${pathOf(account.id, id)}/failover`, body: { client_id: host.id } }), { success: 'This server takes over now', refresh: [['mesh-node', account.id, id]], needs: NEEDS });
  return (
    <Button aria-label={`Let ${name} take over`} busy={run.isPending} onClick={async () => { if (await ask({ title: 'Let this server take over?', body: `Traffic for the networks behind this node goes to ${name} at once, and the server that handles it now waits. Open connections can break for a moment. The new server has to reach the same networks.`, action: 'Take over' })) run.mutate(); }}>
      {!run.isPending && <ArrowRightLeft size={14} />} Take over
    </Button>
  );
}

/** Names of a node. One of them is the main one. */
export function MeshNames({ id }: { id: string }) {
  const def = useMemo((): Resource => ({
    id: 'names', title: 'Names', noun: 'name', about: 'A node can have names of its own, such as office-server.', path: `warp_connector/${enc(id)}/hostnames`, perPage: 100, key: 'id', name: 'hostname', needs: NEEDS,
    columns: [{ label: 'Name', path: 'hostname', as: 'mono' }, { label: 'Main name', path: 'canonical', as: 'yesno' }, { label: 'Added', path: 'created_at', as: 'date' }],
    fields: [{ path: 'hostname', label: 'Name', placeholder: 'office-server', hint: 'One word of letters, numbers and hyphens. The first name of a node is its main name.' }],
    create: { prepare: meshName }, edit: { method: 'PATCH', prepare: meshName },
    actions: [{ label: 'Make it the main name', icon: 'refresh', method: 'PATCH', path: '{id}', fixed: { canonical: true }, confirm: 'The main name of now stays as another name.', done: 'Main name changed', when: (r) => !r.canonical }],
    remove: { warning: 'Whoever uses this name no longer reaches the node by it.' },
  }), [id]);
  return <ResourceCard def={def} />;
}

/** How several servers share the work, and whose address others see. */
export function MeshSettings({ id, children }: { id: string; /** What stands above it in the same card. */ children: ReactNode }) {
  const account = useAccount(), path = `${pathOf(account.id, id)}/configurations`, key = ['mesh-node', account.id, id, 'config'];
  const query = useApi(key, () => get<MeshConfig>(path));
  const save = useAction(async ({ seen, nat_mode }: { seen: MeshConfig; nat_mode: boolean }) => {
    // The request replaces the configuration, so everything else is sent back as it is now.
    const now = await get<MeshConfig>(path);
    if (now.configuration_version !== seen.configuration_version) throw new Error('This node was changed elsewhere in the meantime, so nothing was saved. It is loaded again, so look at it first.');
    await call({ method: 'PUT', path, body: { ha_mode: now.ha_mode, nat_mode, ...(now.config && { config: now.config }) } });
  }, { success: 'Changes saved', refresh: [key], needs: NEEDS });
  return (
    <Card>
      {children}
      <Async query={query} rows={2} needs={NEEDS}>
        {(c) => (
          <div>
            <Setting title="Several servers">{AVAILABILITY[c.ha_mode] ?? c.ha_mode} This was chosen when the node was made.</Setting>
            <Setting title="Hide the addresses of devices" action={<Switch label="Hide the addresses of devices" checked={c.nat_mode} disabled={save.isPending} onChange={async (on) => { if (await ask({ title: on ? 'Hide the addresses of devices?' : 'Show the addresses of devices?', body: on ? 'Computers behind this node then see only its address. Rules there that allow single devices no longer fit.' : 'Computers behind this node then see the address of each device. They need a way back to these addresses, or their answers never arrive.', action: on ? 'Hide addresses' : 'Show addresses' })) save.mutate({ seen: c, nat_mode: on }); }} />}>
              {c.nat_mode ? 'On. Computers behind this node see its address instead of the address of the device (source NAT).' : 'Off. Computers behind this node see the address of each device, and need a route back to it.'}
            </Setting>
          </div>
        )}
      </Async>
    </Card>
  );
}
