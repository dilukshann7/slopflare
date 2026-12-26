import { ChartNoAxesColumn, Pencil, Plus, RotateCcw, ShieldCheck, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useAccount } from '../lib/account';
import { call, CfError, enc, get, useAction, useApi } from '../lib/api';
import { ANALYTICS } from '../lib/data-metrics';
import { ago, dateTime, num, plural } from '../lib/format';
import { leave, useLeaveGuard } from '../lib/leave';
import { course, pointNames, pointNote, rangeOf, top } from '../lib/ranges';
import { go } from '../lib/route';
import { usePins } from '../lib/pins';
import { useWantedRow } from '../lib/wanted';
import { isHidden, loadHits, loadPolicy } from '../lib/zt-figures';
import { actionOf, hiddenBy, inOrder, isOver, KIND_IDS, kindOf, KINDS, moved, notesOf, orderBody, PARTS, sayPolicy, saySchedule, type Kind, type Names, type Policy } from '../lib/zt-policy';
import { BarList } from '../ui/chart';
import { RangePicker, useRange } from '../ui/figures';
import { ask, Async, Badge, Button, Card, Empty, FormError, IconButton, Page, SearchBox, Segmented, Switch, Tabs } from '../ui/kit';
import { RowPin } from '../ui/pin';
import { useResource } from '../ui/resource';
import { Trend, Trends } from '../ui/trend';
import { Notes } from './access-parts';
import { RANGES } from './access-figures';
import type { ItemProps } from './registry';
import { Remarks } from './stores';
import { Facts, Gone, NEEDS, RULES, sourcesIn, useAround, useGatewayNames } from './zt-gateway-parts';
import { GatewayLog } from './zt-gateway-logs';
import { DANGEROUS, PolicyDialog, policyKey, type Start } from './zt-policy-form';

/** What it means to turn a policy on or off, and whether the name has to be typed. */
function question(p: Policy, on: boolean, names: Names) {
  const bad = notesOf(p).filter((n) => n.level === 'bad');
  if (!on) return { title: `Turn off ${p.name}?`, body: p.action === 'block' ? 'What it blocked is open again within about a minute.' : p.action === 'off' ? 'Gateway looks into this traffic again. Apps that do not trust its certificate can stop working.' : 'It no longer counts. The policies below it decide then.', action: 'Turn off' };
  return { title: `Turn on ${p.name}?`, body: <div className="stack tight"><p>{sayPolicy(p, names)}</p><Notes list={bad} /><p>This counts for everybody within about a minute.</p></div>, action: 'Turn on', safe: !bad.length, typeToConfirm: bad.length ? 'block' : undefined };
}
/** Changes only the switch. Everything else in the policy stays, whoever changes it at the same time. */
function useSwitch() {
  const account = useAccount(), { key } = useResource(RULES);
  return useAction(({ p, on }: { p: Policy; on: boolean }) => call({ method: 'PATCH', path: `/accounts/${account.id}/gateway/rules/${enc(p.id)}`, body: { enabled: on } }), { success: ({ p, on }) => `${p.name} is ${on ? 'on' : 'off'}`, refresh: [key, policyKey(account.id)], needs: NEEDS });
}
function useRemove(onDone?: () => void) {
  const account = useAccount(), { key } = useResource(RULES);
  return useAction((p: Policy) => call({ method: 'DELETE', path: `/accounts/${account.id}/gateway/rules/${enc(p.id)}` }), { success: 'Policy deleted', refresh: [key, policyKey(account.id)], needs: NEEDS, onDone });
}
const askRemove = (p: Policy) => ask({ title: `Delete ${p.name}?`, body: `Its conditions are lost. ${p.enabled ? (p.action === 'block' ? 'What it blocks is open again within about a minute.' : 'The policies below it decide then.') : 'It is off, so nothing changes for people.'}`, action: 'Delete policy', typeToConfirm: p.enabled ? (p.name.length <= 40 ? p.name : 'delete') : undefined });

/** How often each policy fitted in the last week. The list also works without it. */
function useHits() {
  const account = useAccount(), range = rangeOf('7d');
  return useApi(['gateway-hits', account.id], () => loadHits(account.id, range)).data;
}

/** The kind that was looked at last. It stays until the app is closed. */
let shownKind: Kind = 'dns';

export function PolicyList() {
  const account = useAccount(), { key, query, reload } = useResource(RULES), rows = (query.data?.rows ?? []) as Policy[], hits = useHits(), around = useAround();
  const [chosen, setChosen] = useState(shownKind), [text, setText] = useState(''), [open, setOpen] = useState<{ id?: string; start?: Start } | null>(null), [draft, setDraft] = useState<{ ids: string[]; seen: string } | null>(null), ids = draft?.ids;
  const kinds = KIND_IDS.filter((k) => ['dns', 'l4', 'http'].includes(k) || rows.some((p) => kindOf(p) === k)), kind = kinds.includes(chosen) ? chosen : 'dns';
  const saved = inOrder(rows, kind), places = (all: Policy[]) => JSON.stringify(inOrder(all, kind).map((p) => [p.id, p.precedence]));
  // What was added meanwhile stands at the end.
  const list = ids ? [...ids.flatMap((id) => saved.find((p) => p.id === id) ?? []), ...saved.filter((p) => !ids.includes(p.id))] : saved, dirty = list.some((p, i) => p !== saved[i]);
  const words = text.trim().toLowerCase(), names = useGatewayNames(sourcesIn(list)), shown = words ? list.filter((p) => `${p.name} ${p.description} ${sayPolicy(p, names)}`.toLowerCase().includes(words)) : list;
  const turn = useSwitch(), remove = useRemove();
  useLeaveGuard(() => dirty, { title: 'Leave without saving the order?', body: 'The policies stay in the order that they had.', action: 'Leave' });
  useWantedRow('rules', { rows, loading: query.isFetching, idOf: (p) => p.id, noun: 'policy' }, (p) => go('gateway', 'rules', p.id));
  const order = useAction(async () => {
    const now = (await reload()).rows as Policy[];
    if (places(now) !== draft!.seen) { setDraft(null); throw new Error('Somebody else changed the policies meanwhile, so nothing was saved. The list is loaded again. Move them once more.'); }
    await call({ method: 'PATCH', path: `/accounts/${account.id}/gateway/rules`, body: orderBody(now, draft!.ids) });
  }, { success: 'Order saved', refresh: [key], needs: NEEDS, inline: true, onDone: () => setDraft(null) });
  const show = async (next: Kind) => { if (dirty && !(await ask({ title: 'Drop the new order?', body: 'It is not saved yet.', action: 'Drop it' }))) return; setDraft(null); shownKind = next; setChosen(next); };
  const move = (p: Policy, to: number) => setDraft({ ids: moved(list, list.indexOf(p), to).map((x) => x.id), seen: draft?.seen ?? places(rows) });
  const flip = async (p: Policy, on: boolean) => { if (await ask(question(p, on, names))) turn.mutate({ p, on }); };
  const guarded = rows.some((p) => p.action === 'block' && /security_categor/.test(p.traffic ?? ''));
  const add = <Button kind="primary" onClick={() => setOpen({ start: { kind } })}><Plus size={15} /> New policy</Button>, danger = !guarded && query.data && <Button onClick={() => setOpen({ start: DANGEROUS })}><ShieldCheck size={14} /> Block dangerous websites</Button>;
  return (
    <div className="stack">
      <Card title={<><h2>Policies</h2>{rows.length > 0 && <span className="count">{num(rows.length)}</span>}</>} actions={rows.length > 0 && <>{list.length > 5 && <SearchBox value={text} onChange={setText} placeholder="Filter policies" />}{danger}{add}</>}>
        <Async query={query} needs={NEEDS} rows={6}>
          {() => !rows.length ? <Empty title="No policies yet" action={<div className="row wrap" style={{ justifyContent: 'center' }}>{danger}{add}</div>}>Everything is allowed until a policy says something else. Begin with one that blocks malware and phishing for everybody.</Empty> : (
            <>
              <div className="zg-kind"><Segmented label="Kind of traffic" value={kind} onChange={show} options={kinds.map((k) => { const n = rows.filter((p) => kindOf(p) === k).length; return [k, `${KINDS[k].title}${n ? ` ${n}` : ''}`]; })} /><p>{KINDS[kind].about}</p></div>
              {!list.length ? <Empty title={`No policies for ${KINDS[kind].all}`}>All {KINDS[kind].all} are allowed, unless a policy of another kind blocks them.</Empty> : !shown.length ? <Empty title={`Nothing matches “${text}”`} action={<Button onClick={() => setText('')}>Clear filter</Button>} /> : shown.map((p) => <PolicyRow key={p.id} policy={p} place={list.indexOf(p)} count={list.length} shared={list.filter((x) => x.read_only).length} names={names} hits={hits} hidden={hiddenBy(list, p)} busy={turn.isPending || order.isPending} onMove={words ? undefined : (to) => move(p, to)} onSwitch={(on) => flip(p, on)} onEdit={() => setOpen({ id: p.id })} onRemove={async () => { if (await askRemove(p)) remove.mutate(p); }} noise={notesOf(p, around).filter((n) => n.level === 'bad')[0]?.text} />)}
              {list.length > 1 && <p className="zg-pad small muted" style={{ paddingTop: 12 }}>{kind === 'http' ? 'Policies with “Do not inspect” count first, then those about isolation, then all others. Within these, Gateway goes from top to bottom, and the first policy that fits decides.' : 'Gateway goes from top to bottom, and the first policy that fits decides.'}{kind === 'dns' && ' Policies that look at the answer count after those that look at the question.'}</p>}
            </>
          )}
        </Async>
      </Card>
      {!dirty && order.error && <div className="ac-save"><span className="grow"><FormError error={order.error} attempt={order.submittedAt} /></span><Button onClick={() => order.reset()}>Close</Button></div>}
      {dirty && (
        <div className="ac-save" role="status">
          <span className="grow"><b>The new order is not saved yet.</b> It can open or close websites for everybody as soon as it is.<FormError error={order.error} attempt={order.submittedAt} /></span>
          <span className="row"><Button disabled={order.isPending} onClick={() => { setDraft(null); order.reset(); }}>Discard</Button><Button kind="primary" busy={order.isPending} onClick={() => order.mutate()}>Save order</Button></span>
        </div>
      )}
      {open && <PolicyDialog id={open.id} start={open.start} onSaved={(_id, to) => { if (open.id) return; setText(''); shownKind = to; setChosen(to); }} onClose={() => setOpen(null)} />}
    </div>
  );
}

function PolicyRow({ policy: p, place, count, shared, names, hits, hidden, busy, noise, onMove, onSwitch, onEdit, onRemove }: { policy: Policy; place: number; count: number; /** So many stand at the top and stay there. */ shared: number; names: Names; hits?: Record<string, number>; hidden?: Policy; busy: boolean; noise?: string; onMove?: (to: number) => void; onSwitch: (on: boolean) => void; onEdit: () => void; onRemove: () => void }) {
  const info = actionOf(p.action), over = isOver(p), n = hits?.[p.id], pins = usePins(useAccount().id);
  const remark = !p.enabled ? undefined : noise ?? (over ? `It ended ${ago(p.expiration!.expires_at)}, so it does nothing.` : hidden ? `It is never reached, because ${hidden.name} decides about everything before.` : undefined);
  return (
    <div className="zg-policy" data-off={!p.enabled || over || undefined}>
      {p.read_only || !onMove || count - shared < 2 ? <span className="zg-place">{place + 1}</span> : <select aria-label={`Place of ${p.name}`} title="Move to another place" disabled={busy} value={place} onChange={(e) => onMove(Number(e.target.value))}>{Array.from({ length: count - shared }, (_, i) => <option key={i} value={shared + i}>{shared + i + 1}</option>)}</select>}
      <div>
        <h3><button type="button" className="link" onClick={() => go('gateway', 'rules', p.id)}>{p.name || 'Policy without a name'}</button> <Badge status={info.status} label={info.label} />{p.read_only && <span className="tag plain">From your organization</span>}{p.expiration?.expires_at && !over && <span className="tag plain">Ends {ago(p.expiration.expires_at)}</span>}</h3>
        <p>{sayPolicy(p, names)}</p>
        {remark && <p className="zg-remark">{remark}</p>}
      </div>
      <div className="zg-side">
        {hits && kindOf(p) !== 'egress' && <span className="zg-count"><b>{n ? num(n) : '0'}</b>in 7 days</span>}
        <Switch label={`${p.name} is on`} checked={!!p.enabled} disabled={busy || p.read_only} onChange={onSwitch} />
        <RowPin pin={{ name: p.name, to: ['gateway', 'rules', p.id], note: 'Policy' }} pins={pins} />
        {!p.read_only && <><IconButton label={`Edit ${p.name}`} onClick={onEdit}><Pencil size={15} /></IconButton><IconButton danger label={`Delete ${p.name}`} onClick={onRemove}><Trash2 size={15} /></IconButton></>}
      </div>
    </div>
  );
}

/* ---------- One policy ---------- */

type Tab = 'overview' | 'log';
const LOGGED = (p: Policy) => ['dns', 'l4', 'http'].includes(kindOf(p));

export function GatewayPolicyPage({ id, tab: at }: ItemProps) {
  const account = useAccount(), path = `/accounts/${account.id}/gateway/rules/${enc(id)}`, query = useApi(policyKey(account.id, id), () => get<Policy>(path)), p = query.data;
  const { query: all, key } = useResource(RULES), names = useGatewayNames(p ? sourcesIn([p]) : []), around = useAround(), [editing, setEditing] = useState(false), [range, setRange] = useRange('gateway', '7d');
  const turn = useSwitch(), remove = useRemove(() => leave(['gateway', 'rules', id], 'gateway', 'rules'));
  const again = useAction(() => call({ method: 'POST', path: `${path}/reset_expiration` }), { success: 'The time starts again', refresh: [key, policyKey(account.id, id)], needs: NEEDS });
  const gone = query.error instanceof CfError && query.error.status === 404, tab: Tab = at === 'log' && p && LOGGED(p) ? 'log' : 'overview', back = { label: 'Policies', onClick: () => go('gateway', 'rules') };
  const list = p ? inOrder((all.data?.rows ?? []) as Policy[], kindOf(p)) : [], place = list.findIndex((x) => x.id === id), hidden = place > 0 ? hiddenBy(list, list[place]) : undefined, shown: typeof range = RANGES.includes(range) ? range : '7d';
  if (gone) return <Page title="Policy" back={back}><Gone what="policy" to={['gateway', 'rules']} /></Page>;
  return (
    <Page
      title={p ? p.name || 'Policy without a name' : '\u00a0'} back={back} part={tab === 'log' ? 'Log' : undefined}
      sub={p && `${actionOf(p.action).label}, ${KINDS[kindOf(p)].title} policy${place >= 0 ? `, place ${place + 1} of ${list.length}` : ''}`}
      actions={p && <>{!p.read_only && <Button busy={turn.isPending} onClick={async () => { if (await ask(question(p, !p.enabled, names))) turn.mutate({ p, on: !p.enabled }); }}>{p.enabled ? 'Turn off' : 'Turn on'}</Button>}{!p.read_only && <Button busy={remove.isPending} onClick={async () => { if (await askRemove(p)) remove.mutate(p); }}><Trash2 size={14} /> Delete</Button>}{!p.read_only && <Button kind="primary" onClick={() => setEditing(true)}><Pencil size={14} /> Edit policy</Button>}</>}
    >
      {p && LOGGED(p) && <Tabs<Tab> tabs={[['overview', 'Overview'], ['log', 'Log']]} value={tab} onChange={(t) => go('gateway', 'rules', id, t)} />}
      <Async query={query} bare needs={NEEDS}>
        {(policy) => tab === 'log' ? <GatewayLog kind={kindOf(policy) as 'dns' | 'l4' | 'http'} policy={id} /> : (
          <div className="stack">
            {policy.read_only && <div className="note-box"><div>This policy comes from your organization and counts in several accounts. It can only be changed there.</div></div>}
            <Card title="What it does" pad>
              <div className="stack">
                <p className="ac-lead"><Badge status={policy.enabled && !isOver(policy) ? 'active' : 'inactive'} label={!policy.enabled ? 'Off' : isOver(policy) ? 'Ended' : 'On'} /> {sayPolicy(policy, names)}</p>
                <Notes list={[...notesOf(policy, around), ...(hidden && policy.enabled ? [{ level: 'warn' as const, text: `This policy is never reached, because ${hidden.name} decides about everything before.` }] : [])]} />
                <Facts list={[...(policy.description ? [['Description', policy.description] as [string, string]] : []), ...(saySchedule(policy.schedule) ? [['Counts', saySchedule(policy.schedule)] as [string, string]] : []), ...(policy.expiration?.expires_at ? [[isOver(policy) ? 'Ended' : 'Ends', <span key="e" className="row wrap">{dateTime(policy.expiration.expires_at)}{policy.expiration.duration && !policy.read_only && <Button busy={again.isPending} onClick={async () => { if (await ask({ title: `Start ${policy.name} again?`, body: `It then counts for another ${policy.expiration!.duration! >= 1440 ? plural(policy.expiration!.duration! / 1440, 'day') : policy.expiration!.duration! >= 60 ? plural(policy.expiration!.duration! / 60, 'hour') : plural(policy.expiration!.duration!, 'minute')}, beginning now.`, action: 'Start again', safe: true })) again.mutate(); }}><RotateCcw size={13} /> Start again</Button>}</span>] as [string, React.ReactNode]] : []), ...(policy.rule_settings?.block_reason ? [['Text for people', policy.rule_settings.block_reason] as [string, string]] : []), ...PARTS.filter((part) => policy[part]).map((part): [string, string, true] => [{ traffic: 'Traffic', identity: 'People and devices', device_posture: 'Checks' }[part], policy[part]!, true]), ['Changed', dateTime(policy.updated_at)]]} />
              </div>
            </Card>
            {LOGGED(policy) && <><div className="row wrap between"><h2>How often it fitted</h2><RangePicker value={shown} onChange={setRange} options={RANGES} /></div><PolicyFigures policy={policy} range={shown} /></>}
          </div>
        )}
      </Async>
      {editing && <PolicyDialog id={id} onClose={() => setEditing(false)} />}
    </Page>
  );
}

function PolicyFigures({ policy, range: at }: { policy: Policy; range: Parameters<typeof rangeOf>[0] }) {
  const account = useAccount(), kind = kindOf(policy) as 'dns' | 'l4' | 'http', query = useApi(['gateway-policy-figures', account.id, policy.id, at], () => loadPolicy(account.id, rangeOf(at), kind, policy.id), { keep: true });
  return (
    <Async query={query} bare needs={ANALYTICS}>
      {({ range, slots, names, people }) => {
        const all = slots.reduce((n, g) => n + g.count, 0);
        return (
          <div className="stack">
            <Trends><Trend wide title={KINDS[kind].all.replace(/^./, (c) => c.toUpperCase())} icon={ChartNoAxesColumn} value={num(all)} note={all ? `Decided by this policy in ${range.label}` : policy.enabled ? 'It did not fit in this period' : 'The policy is off'} bars points={pointNames(range)} lines={[{ name: actionOf(policy.action).label, values: course(range, slots, (g) => g.dimensions.slot, (g) => g.count, 'sum'), ...(policy.action === 'block' ? { color: 'var(--bad)' } : {}) }]} /></Trends>
            {all > 0 && <div className="ac-half"><BarList title={kind === 'l4' ? 'Servers' : 'Websites'} items={top(names, (g) => g.dimensions.name || 'Not known', (g) => g.count)} empty="Nothing is known." />{people && <BarList title="People" items={top(people, (g) => (isHidden(g.dimensions.email) ? 'Hidden' : g.dimensions.email || 'Not known'), (g) => g.count)} empty="Nobody is known." />}</div>}
            <Remarks>{pointNote(range)} The figures are estimates from samples.</Remarks>
          </div>
        );
      }}
    </Async>
  );
}
