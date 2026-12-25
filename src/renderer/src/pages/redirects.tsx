import { useAccount } from '../lib/account';
import { call, CfError, get, useAction, useApi } from '../lib/api';
import { inUse, REDIRECTS, switchRequests } from '../lib/redirects';
import type { Row } from '../lib/resource';
import type { Ruleset } from '../lib/rules';
import { ask, Async, Badge, Button, Card } from '../ui/kit';

/** The rules of the account, or null while there are none. Only a 404 says that: after any other error, nobody knows. */
async function load(account: string): Promise<Ruleset | null> {
  try {
    return await get<Ruleset>(`/accounts/${account}/rulesets/phases/${REDIRECTS}/entrypoint`);
  } catch (error) {
    if (error instanceof CfError && error.status === 404) return null;
    throw error;
  }
}

/** Lists of redirects do nothing by themselves. This shows which ones are in use, and turns them on and off. */
export function RedirectSwitches({ lists }: { lists: Row[] }) {
  const account = useAccount();
  const key = ['redirect-rules', account.id];
  // An object, because a query may not return null for "not there" and "not loaded" alike.
  const query = useApi(key, async () => ({ set: await load(account.id) }));
  const save = useAction(async ({ name, on }: { name: string; on: boolean }) => {
    // Read again, so that rules that were added or changed in the meantime are never replaced.
    for (const req of switchRequests(account.id, await load(account.id), name, on)) await call(req);
  }, { success: (v) => `Redirects of ${v.name} turned ${v.on ? 'on' : 'off'}`, refresh: [key, ['resource', `/accounts/${account.id}/rules/lists`]], needs: 'Mass URL Redirects' });
  const change = async (name: string, on: boolean) => {
    const yes = await ask({
      title: `Turn ${on ? 'on' : 'off'} the redirects of ${name}?`,
      body: on ? 'Visitors are redirected at once on every domain of this account that the list names. This works only for hostnames that are proxied by Cloudflare.' : 'Visitors get the old addresses again. The list and its entries stay.',
      action: `Turn ${on ? 'on' : 'off'} redirects`, safe: on,
    });
    if (yes) save.mutate({ name, on });
  };
  if (!lists.length) return null;
  return (
    <Card title="Redirects">
      <p className="muted" style={{ padding: '0 20px 6px' }}>A list of redirects does nothing until you turn it on here.</p>
      <Async query={query} rows={lists.length} needs="Mass URL Redirects">
        {({ set }) => lists.map(({ id, name }) => {
          const on = inUse(set, name);
          return (
            <div className="setting" key={id}>
              <div className="grow">
                <h3 className="row wrap"><span className="mono break">{name}</span><Badge status={on ? 'on' : 'off'} label={on ? 'On' : 'Not in use'} /></h3>
                <p>{on ? 'Visitors are redirected.' : 'Visitors still get the old addresses.'}</p>
              </div>
              <Button aria-label={`Turn ${on ? 'off' : 'on'} the redirects of ${name}`} busy={save.isPending && save.variables.name === name} disabled={save.isPending} onClick={() => change(name, !on)}>Turn {on ? 'off' : 'on'}</Button>
            </div>
          );
        })}
      </Async>
    </Card>
  );
}
