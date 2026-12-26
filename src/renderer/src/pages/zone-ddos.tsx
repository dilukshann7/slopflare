import { ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { call, useAction, useApi } from '../lib/api';
import { ACTIONS, chosenElsewhere, DDOS_PHASE as PHASE, levelName, mainRule, SENSITIVITY, singleOf, wholeOf, withChoice, type DdosRule } from '../lib/ddos';
import { num } from '../lib/format';
import { go } from '../lib/route';
import { definition, everything, type Rule } from '../lib/rules';
import { loadRuleset, rulesetKey, useRulesets } from '../lib/rulesets';
import type { Zone } from '../lib/types';
import { ask, Async, Badge, Button, Card, Empty, Field, SearchBox } from '../ui/kit';
import { addRule, currentRule, loadRules, useRules } from '../ui/rule-editor';
import { Choices } from '../ui/steps';
import { ChangeDialog } from './compute-forms';
import { useFilters } from './zone-data';
import './moving.css';
import './zone-figures.css';

const NEEDS = 'HTTP DDoS Managed Ruleset', FIRST = 12;
const actionName = (id?: string) => ACTIONS.find(([a]) => a === (id ?? ''))?.[1] ?? (id === 'log' ? 'Log only' : id!.replace(/_/g, ' '));

type Wish = { action?: string; sensitivity_level?: string };
/** Changes one choice, starting from the rule as it is at Cloudflare now. `seen` is the rule that the person looked at. */
async function save(zone: Zone, set: string, wish: Wish, seen: Rule | undefined, id?: string) {
  const now = mainRule((await loadRules(zone.id, PHASE))?.rules), params = withChoice(now, set, wish, id);
  if (chosenElsewhere(seen, now, id)) throw new Error(`This was changed elsewhere after you opened it, so nothing was saved. ${id ? 'The table shows the new choice.' : 'Close this window and open it again, so that the other change is not lost.'}`);
  if (!now) return params && addRule(zone.id, PHASE, { action: 'execute', action_parameters: params, expression: 'true', description: 'HTTP DDoS protection of this domain', enabled: true });
  const { path } = await currentRule(zone.id, PHASE, now);
  // A rule that chooses nothing would still hide the choices of the account.
  return params ? call({ method: 'PATCH', path, body: { ...definition(now), action_parameters: params, enabled: true } }) : call({ method: 'DELETE', path });
}

export function DdosProtection({ zone }: { zone: Zone }) {
  const rules = useRules(zone, PHASE), sets = useRulesets(zone), set = sets.data?.find((r) => r.kind === 'managed' && r.phase === PHASE), main = mainRule(rules.data?.rules), others = (rules.data?.rules ?? []).filter((r) => r !== main && !everything(r.expression)), now = wholeOf(main), [open, setOpen] = useState<{ was?: Rule }>(), [, setFilters] = useFilters(zone, 'events');
  const events = () => { setFilters([{ field: 'source', op: 'is', value: 'l7ddos' }]); go('zones', zone.id, 'security', 'events'); };
  if (sets.data && !set) return <Card title="DDoS protection"><Empty title="Cloudflare names no ruleset for this domain">The protection works all the same. It just cannot be changed here.</Empty></Card>;
  return (
    <Async query={sets.data ? rules : sets} needs={NEEDS}>
      {() => (
        <div className="stack">
          <Card title="Protection against floods of requests" actions={<><Button onClick={events}>See what it stopped</Button><Button kind="primary" onClick={() => setOpen({ was: main })}>Change</Button></>}>
            <p className="zf-lead"><ShieldCheck size={15} style={{ verticalAlign: '-2px' }} /> It is always on, for every plan, and cannot be turned off. If it stops real visitors, for example during a sale, you can make it less sensitive.</p>
            <div className="domain-facts"><dl className="kv-list">
              <dt>Sensitivity</dt><dd>{levelName(now.sensitivity_level)} <span className="muted">{SENSITIVITY.find(([s]) => s === (now.sensitivity_level ?? 'default'))?.[2]}</span></dd>
              <dt>What it does</dt><dd>{actionName(now.action)}{!now.action && <span className="muted"> Blocks, challenges or slows down, whatever fits the attack.</span>}</dd>
            </dl></div>
            {others.length > 0 && <p className="zf-lead">{others.length} more {others.length === 1 ? 'choice counts' : 'choices count'} only for some requests: {others.map((r) => r.description || r.expression).join(', ')}. Cloudflare looks at all of them from top to bottom. Change those in the dashboard.</p>}
          </Card>
          {set && <Single zone={zone} set={set.id} />}
          {open && set && <LevelDialog zone={zone} set={set.id} was={open.was} onClose={() => setOpen(undefined)} />}
        </div>
      )}
    </Async>
  );
}

function LevelDialog({ zone, set, was, onClose }: { zone: Zone; set: string; was?: Rule; onClose: () => void }) {
  const now = wholeOf(was), [level, setLevel] = useState(now.sensitivity_level ?? 'default'), [action, setAction] = useState(now.action ?? ''), lower = SENSITIVITY.findIndex(([s]) => s === level) > SENSITIVITY.findIndex(([s]) => s === (now.sensitivity_level ?? 'default'));
  return (
    <ChangeDialog wide title="Protection against floods of requests" action="Save protection" success="Protection saved" needs={NEEDS} refresh={[['rules', zone.id, PHASE]]} onClose={onClose} same={() => level === (now.sensitivity_level ?? 'default') && action === (now.action ?? '')}
      sure={async () => !lower || ask({ title: `Lower the sensitivity to ${levelName(level).toLowerCase()}?`, body: 'More requests of an attack reach your server before Cloudflare acts. If your server cannot take them, the site goes down. Go back to High when the busy time is over.', action: 'Lower sensitivity' })} send={() => save(zone, set, { sensitivity_level: level, action }, was)}>
      <Choices label="Sensitivity" value={level} onChange={setLevel} options={SENSITIVITY} />
      <Field label="What happens to requests of an attack" hint="A managed challenge lets real visitors through, but stops apps and programs that call your API."><select value={action} onChange={(e) => setAction(e.target.value)}>{!ACTIONS.some(([a]) => a === action) && <option value={action}>{actionName(action)}</option>}{ACTIONS.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></Field>
    </ChangeDialog>
  );
}

/** Single rules, for somebody who knows from an event which one stopped the wrong visitors. */
function Single({ zone, set }: { zone: Zone; set: string }) {
  const query = useApi(rulesetKey(zone, set), () => loadRuleset(zone, set)), rules = useRules(zone, PHASE), main = mainRule(rules.data?.rules), [text, setText] = useState(''), [all, setAll] = useState(false);
  const change = useAction(({ id, wish, seen }: { id: string; wish: Wish; seen: Rule | undefined }) => save(zone, set, wish, seen, id), { success: 'Rule saved', refresh: [['rules', zone.id, PHASE]], needs: NEEDS });
  return (
    <Card title={<><h2>Single rules</h2>{query.data?.rules && <span className="count">{num(query.data.rules.length)}</span>}</>} actions={<SearchBox value={text} onChange={setText} placeholder="Find a rule" />}>
      <Async query={query} needs={NEEDS}>
        {(data) => {
          const words = text.toLowerCase().trim(), list = ((data.rules ?? []) as DdosRule[]).filter((r) => !words || `${r.description} ${r.id} ${r.categories?.join(' ')}`.toLowerCase().includes(words)), sorted = [...list].sort((a, b) => Number(!!singleOf(b.id, main)) - Number(!!singleOf(a.id, main))), shown = all || words ? sorted.slice(0, 200) : sorted.slice(0, FIRST);
          return !list.length ? <Empty title={words ? `Nothing matches “${text}”` : 'No rules'} /> : (
            <>
              <div className="table-wrap">
                <table>
                  <thead><tr><th>Rule</th><th>Sensitivity</th><th>What it does</th></tr></thead>
                  <tbody>
                    {shown.map((r) => {
                      const own = singleOf(r.id, main), name = r.description || r.id, set = async (wish: Wish) => { if (wish.sensitivity_level !== 'eoff' || (await ask({ title: 'Nearly turn off this rule?', body: `Attacks that only the rule “${name}” knows reach your server.`, action: 'Nearly turn off' }))) change.mutate({ id: r.id, wish, seen: main }); };
                      return (
                        <tr key={r.id}>
                          <td><div className="break">{name} {own && <Badge status="on" label="Changed" />}</div><div className="small faint mono">{r.id}</div></td>
                          <td><select aria-label={`Sensitivity of ${name}`} value={own?.sensitivity_level ?? ''} disabled={change.isPending} onChange={(e) => set({ action: own?.action, sensitivity_level: e.target.value })}><option value="">As above</option>{SENSITIVITY.map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select></td>
                          <td><select aria-label={`What ${name} does`} value={own?.action ?? ''} disabled={change.isPending} onChange={(e) => set({ action: e.target.value, sensitivity_level: own?.sensitivity_level })}><option value="">As above</option>{ACTIONS.slice(1).map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="table-foot"><span>Some rules cannot be changed. Cloudflare then says so.</span>{!words && list.length > FIRST && <Button onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${num(list.length)}`}</Button>}</div>
            </>
          );
        }}
      </Async>
    </Card>
  );
}
