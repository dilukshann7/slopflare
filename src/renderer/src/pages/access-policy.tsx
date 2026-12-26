import { Pencil, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { DECISIONS, extras, rulesOf, saysPolicy, saysWho, notesOf, timeWords, type Policy } from '../lib/access-rules';
import { usedBy, type Usage } from '../lib/access-apps';
import { useAccount } from '../lib/account';
import { call, CfError, enc, get, useAction, useApi } from '../lib/api';
import { ago, dateTime, num } from '../lib/format';
import { leave } from '../lib/leave';
import type { Row } from '../lib/resource';
import { go } from '../lib/route';
import { ask, Async, Badge, Button, Card, Empty, Page, Tabs } from '../ui/kit';
import { useResource } from '../ui/resource';
import { APPS_NEED, Gone, GroupDialog, GROUPS_NEED, LISTS, Notes, PolicyDialog, policyKey, PolicyTest, RuleParts, settled, useRuleNames } from './access-parts';
import type { ItemProps } from './registry';

type Tab = 'rules' | 'test';
const TABS: [Tab, string][] = [['rules', 'Rules'], ['test', 'Test']];

/** A policy that several applications can share. */
export function PolicyPage({ id, tab: at }: ItemProps) {
  const account = useAccount(), path = `/accounts/${account.id}/access/policies/${enc(id)}`, list = useResource(LISTS.policies);
  const query = useApi(policyKey(account.id, id), () => get<Policy>(path)), policy = query.data, names = useRuleNames(policy ? rulesOf([policy]) : []);
  const usage = useApi([...policyKey(account.id, id), 'usage'], async () => { const res = await call<Usage | null>({ path: `${path}/usage`, query: { per_page: 1000 } }); return usedBy(res.result ?? {}, res.resultInfo?.total_count); });
  const [editing, setEditing] = useState(false), tab = TABS.find(([t]) => t === at)?.[0] ?? 'rules';
  const used = usage.data ? usage.data.here + usage.data.elsewhere : policy?.app_count;
  const remove = useAction(async () => {
    // Asked again, because an application that lost this policy would lock people out.
    const now = await get<Usage>(`${path}/usage`);
    if (now.apps?.length || now.cross_account?.length) throw new Error('An application uses this policy by now, so it was not deleted.');
    await call({ method: 'DELETE', path });
  }, { success: 'Policy deleted', refresh: [list.key, policyKey(account.id, id)], needs: APPS_NEED, onDone: () => leave(['access', 'policies', id], 'access', 'policies') });
  const gone = query.error instanceof CfError && query.error.status === 404;
  return (
    <Page
      title={policy?.name ?? (gone ? 'Policy' : '\u00a0')} back={{ label: 'Policies', onClick: () => go('access', 'policies') }} part={TABS.find(([t]) => t === at)?.[1]}
      sub={policy && `${DECISIONS.find(([d]) => d === policy.decision)?.[1] ?? policy.decision}${used === undefined ? '' : `, used by ${used === 1 ? 'one application' : `${num(used)} applications`}`}`}
      actions={policy && <>{used === 0 && <Button busy={remove.isPending} onClick={async () => { if (await ask({ title: `Delete ${policy.name}?`, body: 'No application uses this policy. Its rules are lost.', action: 'Delete policy' })) remove.mutate(); }}><Trash2 size={14} /> Delete</Button>}<Button kind="primary" onClick={() => setEditing(true)}><Pencil size={14} /> Edit policy</Button></>}
    >
      {gone ? <Card><Gone what="policy" list="policies" /></Card> : <>
        <Tabs tabs={TABS} value={tab} onChange={(t) => go('access', 'policies', id, t)} />
        <Async query={query} bare needs={APPS_NEED}>
          {(p) => tab === 'test' ? <Card title="Test with your people" pad><PolicyTest policies={() => [id]} of={String(p.updated_at)} /></Card> : (
            <div className="stack">
              <Card title="What it does" pad>
                <div className="stack">
                  <p className="ac-lead">{saysPolicy(p, names)}</p>
                  <Notes list={settled(notesOf(p, names))} />
                  <RuleParts item={p} names={names} />
                  <p className="small muted">{[...extras(p), ...(p.session_duration && p.decision !== 'deny' ? [`A sign-in counts for ${timeWords(p.session_duration)}`] : p.decision === 'allow' ? ['A sign-in counts as long as the application says'] : [])].map((t) => `${t}.`).join(' ')} {p.updated_at && <span title={dateTime(p.updated_at)}>Changed {ago(p.updated_at)}.</span>}</p>
                </div>
              </Card>
              <Card title="Applications with this policy">
                <Async query={usage} rows={2} needs={APPS_NEED}>
                  {({ apps, here, elsewhere: others }) => !here && !others ? <Empty title="No application uses it yet">Open an application and choose Policies to add it there. Until then, this policy changes nothing.</Empty> : (
                    <>
                      <AppLinks apps={apps} />
                      {here > apps.length && <p className="ac-pad small muted">{apps.length ? 'And ' : ''}{num(here - apps.length)} more in this account that are not listed here.</p>}
                      {others > 0 && <p className="ac-pad small muted">{others === 1 ? 'One more application' : `${num(others)} more applications`} in other accounts of your organization.</p>}
                    </>
                  )}
                </Async>
              </Card>
            </div>
          )}
        </Async>
      </>}
      {editing && <PolicyDialog id={id} onClose={() => setEditing(false)} />}
    </Page>
  );
}

const AppLinks = ({ apps, to = 'apps' }: { apps: { id: string; name: string }[]; to?: string }) => (
  <div className="table-wrap"><table><tbody>{apps.map((a) => <tr key={a.id}><td><div className="cell"><button type="button" className="link" onClick={() => (to === 'apps' ? go('access', 'apps', a.id, 'policies') : go('access', to, a.id))}>{a.name || a.id}</button></div></td></tr>)}</tbody></table></div>
);

/** People that several policies share. */
export function GroupPage({ id }: ItemProps) {
  const account = useAccount(), path = `/accounts/${account.id}/access/groups/${enc(id)}`, list = useResource(LISTS.groups), key = ['access-group', account.id, id];
  const query = useApi(key, () => get<Row>(path)), group = query.data, names = useRuleNames(group ? rulesOf([group as Policy]) : []);
  // Cloudflare has no list of where a group is used, so the policies and applications are looked through.
  const policies = useResource(LISTS.policies).query, apps = useResource(LISTS.apps).query, groups = list.query;
  const holds = (item: Row) => rulesOf([item as Policy]).some((r) => r.group?.id === id);
  const [editing, setEditing] = useState(false), gone = query.error instanceof CfError && query.error.status === 404;
  const inPolicies = policies.data?.rows.filter(holds) ?? [], inApps = apps.data?.rows.filter((a) => (a.policies as Policy[] | undefined)?.some((p) => p.reusable === false && holds(p))) ?? [], inGroups = groups.data?.rows.filter((g) => g.id !== id && holds(g)) ?? [];
  const sure = !!policies.data && !!apps.data && !!groups.data, used = inPolicies.length + inApps.length + inGroups.length;
  const remove = useAction(() => call({ method: 'DELETE', path }), { success: 'Group deleted', refresh: [list.key, key], needs: GROUPS_NEED, onDone: () => leave(['access', 'groups', id], 'access', 'groups') });
  const askRemove = async () => {
    const yes = await ask({ title: `Delete ${group!.name}?`, body: sure && !used ? 'No policy uses this group.' : `${sure ? `${used === 1 ? 'One policy, application or group uses' : `${num(used)} policies, applications or groups use`} it.` : 'Slopflare could not check where it is used.'} They stop matching these people, so people can lose access, and people whom a policy blocks through this group are no longer blocked.`, action: 'Delete group', typeToConfirm: sure && !used ? undefined : 'delete' });
    if (yes) remove.mutate();
  };
  return (
    <Page title={group?.name ?? (gone ? 'Group' : '\u00a0')} back={{ label: 'Groups', onClick: () => go('access', 'groups') }} sub={group && (sure ? `Used in ${used === 1 ? 'one place' : `${num(used)} places`}` : 'A set of people that policies share')} actions={group && <><Button busy={remove.isPending} onClick={askRemove}><Trash2 size={14} /> Delete</Button><Button kind="primary" onClick={() => setEditing(true)}><Pencil size={14} /> Edit group</Button></>}>
      {gone ? <Card><Gone what="group" list="groups" /></Card> : (
        <Async query={query} bare needs={GROUPS_NEED}>
          {(g) => (
            <div className="stack">
              <Card title="Who is in it" pad><div className="stack"><p className="ac-lead">{saysWho(g, names)}.</p><RuleParts item={g} names={names} /><p className="small muted">{Array.isArray(g.is_default) && g.is_default.length > 0 && 'New applications in Cloudflare start with this group. '}{g.updated_at && <span title={dateTime(g.updated_at)}>Changed {ago(g.updated_at)}.</span>}</p></div></Card>
              <Card title="Where it is used">
                <Async query={policies} rows={2} needs={APPS_NEED}>
                  {() => !used ? <Empty title="No policy uses it yet">Edit a policy and choose this group there. Until then, it changes nothing.</Empty> : (
                    <div className="table-wrap"><table>
                      <thead><tr><th>Name</th><th>What</th></tr></thead>
                      <tbody>{([['policies', 'Policy', inPolicies], ['apps', 'Policy of one application', inApps], ['groups', 'Group', inGroups]] as const).flatMap(([to, what, rows]) => rows.map((r) => <tr key={r.id}><td><div className="cell"><button type="button" className="link" onClick={() => go('access', to, r.id)}>{r.name}</button></div></td><td>{to === 'policies' ? <Badge status={r.decision} label={DECISIONS.find(([d]) => d === r.decision)?.[1]} /> : what}</td></tr>))}</tbody>
                    </table></div>
                  )}
                </Async>
              </Card>
            </div>
          )}
        </Async>
      )}
      {editing && group && <GroupDialog group={group} onClose={() => setEditing(false)} />}
    </Page>
  );
}
