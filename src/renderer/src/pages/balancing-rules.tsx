import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useAction } from '../lib/api';
import { ruleText, sortRules, withRule, type Balancer, type BalancerRule } from '../lib/balancing';
import { ask, Button, Card, Empty, Field, IconButton, Switch } from '../ui/kit';
import { Choices } from '../ui/steps';
import { useSaveBalancer, type BalancerProps } from './balancing-balancer';
import { BALANCERS_NEED as NEEDS, PoolPicker } from './balancing-parts';
import { ChangeDialog } from './compute-forms';
import { Toggle } from './zone-ssl';

/** Rules that treat some requests differently. Cloudflare keeps them as one list, which is always sent as a whole. */
export function Rules(props: BalancerProps) {
  const { balancer: b, nameOf } = props, { save, refresh } = useSaveBalancer(props), rules = b.rules ?? [], [open, show] = useState<{ at: number | null; balancer: Balancer }>(), setOpen = (at: number | null) => show({ at, balancer: b });
  // The whole list is sent, and a rule is known only by its place, so a change belongs to the list that was on the screen.
  const change = useAction(({ next, seen }: { next: BalancerRule[]; seen: Balancer; done: string }) => save({ rules: next }, seen), { success: (v) => v.done, refresh, needs: NEEDS });
  const nameFor = (r: BalancerRule, at: number) => r.name || `Rule ${at + 1}`;
  const toggle = async (rule: BalancerRule, at: number, on: boolean) => {
    const yes = await ask({ title: on ? `Use the rule ${nameFor(rule, at)}?` : `Stop using the rule ${nameFor(rule, at)}?`, body: on ? `${ruleText(rule, nameOf)}, for all requests that match it.` : 'Requests that it matched are treated like all others.', action: on ? 'Turn on rule' : 'Turn off rule', safe: on });
    if (yes) change.mutate({ next: withRule(rules, at, { ...rule, disabled: !on }), seen: b, done: on ? 'Rule turned on' : 'Rule turned off' });
  };
  const remove = async (rule: BalancerRule, at: number) => { if (await ask({ title: `Delete the rule ${nameFor(rule, at)}?`, body: 'Requests that it matched are treated like all others.', action: 'Delete rule' })) change.mutate({ next: withRule(rules, at, null), seen: b, done: 'Rule deleted' }); };
  const add = <Button kind="primary" onClick={() => setOpen(null)}><Plus size={15} /> Add rule</Button>;
  return (
    <div className="stack">
      <Card title={<><h2>Rules</h2>{rules.length > 0 && <span className="count">{rules.length}</span>}</>} actions={rules.length > 0 && add}>
        {!rules.length ? <Empty title="No rules yet" action={add}>A rule sends some requests to other pools, such as everything below /api, or answers them without any server.</Empty> : (
          <>
            <div className="table-wrap">
              <table>
                <thead><tr><th>Rule</th><th>When</th><th>What it does</th><th>On</th><th><span className="sr">Actions</span></th></tr></thead>
                <tbody>
                  {sortRules(rules).map(({ rule, at }) => (
                    <tr key={at}>
                      <td>{nameFor(rule, at)}</td><td>{rule.condition ? <span className="rule-when mono" title={rule.condition}>{rule.condition}</span> : 'Every request'}</td><td>{ruleText(rule, nameOf)}{rule.terminates && <div className="small muted">Later rules are left out</div>}</td>
                      <td><Switch label={`On: ${nameFor(rule, at)}`} checked={!rule.disabled} disabled={change.isPending} onChange={(on) => toggle(rule, at, on)} /></td>
                      <td className="end"><IconButton label={`Edit ${nameFor(rule, at)}`} disabled={change.isPending} onClick={() => setOpen(at)}><Pencil size={15} /></IconButton><IconButton danger label={`Delete ${nameFor(rule, at)}`} disabled={change.isPending} onClick={() => remove(rule, at)}><Trash2 size={15} /></IconButton></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="table-foot"><span>Cloudflare looks at them from top to bottom. Each load balancer can have one rule. More need the Enterprise plan.</span></div>
          </>
        )}
      </Card>
      {open && <RuleDialog {...props} {...open} onClose={() => show(undefined)} />}
    </div>
  );
}

const EXAMPLES: [string, string][] = [['Below a path', 'starts_with(http.request.uri.path, "/api/")'], ['From a network', 'ip.src in {203.0.113.0/24}'], ['With a header', 'any(http.request.headers["x-beta"][*] == "1")']];
type Kind = 'pools' | 'answer' | 'move';

function RuleDialog({ at, onClose, ...props }: BalancerProps & { at: number | null; onClose: () => void }) {
  const { balancer: b, pools, stateOf } = props, { save, refresh } = useSaveBalancer(props), rules = b.rules ?? [], old = at === null ? undefined : rules[at], o = old?.overrides ?? {}, r = old?.fixed_response;
  const start = { name: old?.name ?? '', condition: old?.condition ?? '', kind: (r ? (r.location ? 'move' : 'answer') : 'pools') as Kind, ids: (o.default_pools ?? o.pools ?? []) as string[], fallback: (o.fallback_pool ?? '') as string, status: String(r?.status_code ?? 503), text: r?.message_body ?? '', type: r?.content_type ?? 'text/plain', to: r?.location ?? '', last: !!old?.terminates };
  const [f, setForm] = useState(start), set = (c: Partial<typeof start>) => setForm((x) => ({ ...x, ...c })), more = Object.keys(o).filter((k) => !['default_pools', 'pools', 'fallback_pool'].includes(k));
  const rule = (): BalancerRule => {
    const next: BalancerRule = { ...old, name: f.name.trim(), condition: f.condition.trim(), terminates: f.last };
    if (f.kind === 'pools') {
      delete next.fixed_response;
      const { default_pools: _, pools: list, fallback_pool: __, ...rest } = o;
      next.overrides = { ...rest, ...(f.ids.length ? (list ? { pools: f.ids } : { default_pools: f.ids }) : {}), ...(f.fallback && { fallback_pool: f.fallback }) };
    } else {
      delete next.overrides;
      next.fixed_response = f.kind === 'move' ? { ...r, status_code: Number(f.status), location: f.to.trim() } : { status_code: Number(f.status), message_body: f.text, content_type: f.type.trim() };
      // Cloudflare ends with such an answer in any case.
      delete next.terminates;
    }
    return next;
  };
  const problem = () => {
    if (!f.name.trim()) return 'Give the rule a name.';
    if (!f.condition.trim()) return 'Enter a condition. Without one, the rule would count for every request.';
    if (f.kind === 'pools') return f.ids.length || more.length ? null : 'Choose at least one pool.';
    if (f.kind === 'move') return !/^https?:\/\/\S+$|^\/\S*$/.test(f.to.trim()) ? 'Enter the address to go to, such as https://www.example.com/.' : /^30[12378]$/.test(f.status) ? null : 'For another address, the status has to be 301, 302, 303, 307 or 308.';
    return /^[1-5]\d\d$/.test(f.status) ? (f.text.length > 1024 ? 'The text can have at most 1,024 characters.' : null) : 'Status must be a number such as 503.';
  };
  const sure = async () => old?.disabled || ask({ title: old ? 'Save this rule?' : 'Add this rule?', body: `${ruleText(rule(), props.nameOf)}, for all requests that match the condition. This counts within seconds.${f.kind === 'pools' && f.ids.length && f.ids.every((id) => ['down', 'off'].includes(stateOf(id) ?? '')) ? ' None of these pools is usable now.' : ''}`, action: old ? 'Save rule' : 'Add rule', safe: true });
  return (
    <ChangeDialog wide title={old ? `Edit ${old.name || 'rule'}` : 'Add rule'} action={old ? 'Save rule' : 'Add rule'} success={old ? 'Rule saved' : 'Rule added'} needs={NEEDS} refresh={refresh} onClose={onClose} problem={problem} same={() => !!old && JSON.stringify(f) === JSON.stringify(start)} sure={sure} send={() => save({ rules: withRule(rules, at, rule()) })}>
      <Field label="Name"><input value={f.name} maxLength={200} placeholder="API to its own servers" onChange={(e) => set({ name: e.target.value })} /></Field>
      <div className="field">
        <Field label="When" hint={b.proxied ? 'An expression in Cloudflare’s Rules language.' : 'An expression in Cloudflare’s Rules language. Without the proxy, only addresses, networks and DNS questions are known.'}><textarea rows={2} value={f.condition} spellCheck={false} placeholder={EXAMPLES[0][1]} onChange={(e) => set({ condition: e.target.value })} /></Field>
        {b.proxied && <span className="row wrap small" style={{ gap: '2px 14px' }}><span className="muted">Examples:</span>{EXAMPLES.map(([name, text]) => <button key={name} type="button" className="link go" onClick={() => set({ condition: text })}>{name}</button>)}</span>}
      </div>
      <Choices label="Then" value={f.kind} onChange={(kind) => set({ kind, status: kind === 'move' ? '302' : kind === 'answer' && f.kind === 'move' ? '503' : f.status })} options={[['pools', 'Use other pools', 'Instead of the main list'], ['answer', 'Answer directly', 'Without asking a server'], ['move', 'Send to another address', 'With a redirect']]} />
      {f.kind === 'pools' && (
        <>
          <PoolPicker label="Pools, in their order" value={f.ids} onChange={(ids) => set({ ids })} stateOf={stateOf} pools={pools} />
          <Field label="When all of them are down"><select value={f.fallback} onChange={(e) => set({ fallback: e.target.value })}><option value="">The fallback pool of the load balancer</option>{pools.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
          {more.length > 0 && <p className="small muted">This rule also changes {more.map((k) => k.replace(/_/g, ' ')).join(', ')}. That stays as it is.</p>}
          <Toggle label="Leave out later rules" checked={f.last} onChange={(last) => set({ last })} />
        </>
      )}
      {f.kind === 'answer' && <><div className="mv-pair"><Field label="Status"><input inputMode="numeric" value={f.status} onChange={(e) => set({ status: e.target.value })} /></Field><Field label="Type of the text"><input className="mono" value={f.type} maxLength={32} spellCheck={false} onChange={(e) => set({ type: e.target.value })} /></Field></div><Field label="Text"><textarea rows={3} value={f.text} onChange={(e) => set({ text: e.target.value })} /></Field></>}
      {f.kind === 'move' && <div className="mv-pair"><Field label="Address"><input className="mono" value={f.to} spellCheck={false} placeholder="https://www.example.com/" onChange={(e) => set({ to: e.target.value })} /></Field><Field label="Status"><select value={f.status} onChange={(e) => set({ status: e.target.value })}>{['301', '302', '303', '307', '308'].map((s) => <option key={s}>{s}</option>)}</select></Field></div>}
    </ChangeDialog>
  );
}
