import { Info, Plus, X } from 'lucide-react';
import { useState } from 'react';
import { NEEDS, tokenConfigs, tokenRules } from '../data/api-shield';
import { call, enc, useAction } from '../lib/api';
import { excludedOf, hostsOf, keysText, MAX_SOURCES, policyText, readKeys, readPolicy, readSource, rulesWith, selectorOf, sourceProblem, sourceText, type Key, type Policy, type Selector, type TokenSource } from '../lib/api-shield';
import { changedSince, type Row } from '../lib/resource';
import { go } from '../lib/route';
import type { Zone } from '../lib/types';
import { ask, Async, Button, Dialog, Field, FormError, IconButton, SearchBox, Segmented, Switch } from '../ui/kit';
import { ResourceCard, useResource } from '../ui/resource';
import { AddOn, EDIT, listed, many, useOperations, withoutAddOn } from './api-shield-parts';

interface Config {
  id: string;
  title: string;
  description?: string;
  token_sources: string[];
  credentials: { keys: Key[] };
}
interface Rule {
  id: string;
  title: string;
  description?: string;
  action: 'log' | 'block';
  enabled: boolean;
  expression: string;
  selector: Selector;
}

export function TokenChecks({ zone }: { zone: Zone }) {
  const configs = useResource(tokenConfigs, zone), rules = useResource(tokenRules, zone);
  const [open, setOpen] = useState<{ kind: 'config' | 'rule'; id?: string }>();
  const close = () => setOpen(undefined);
  const find = <T,>(rows: Row[] | undefined) => rows?.find((r) => r.id === open?.id) as T | undefined;
  if (withoutAddOn(configs.query.error) && !configs.query.data) return <AddOn zone={zone} title="Token checks are not available here" error={configs.query.error!}>Cloudflare can check the JSON Web Tokens of your API before a request reaches your server.</AddOn>;
  const used = configs.query.data?.rows ?? [];
  // A configuration that a rule asks for cannot go without breaking the rule.
  const guarded = { ...tokenConfigs, remove: { ...tokenConfigs.remove, warning: (row: Row) => {
    const names = rulesWith(rules.query.data?.rows ?? [], row.id).map((r) => r.title);
    return names.length ? `The ${names.length === 1 ? 'rule' : 'rules'} ${listed(names)} ${names.length === 1 ? 'uses' : 'use'} it. Without it, requests with a good token may be ${rulesWith(rules.query.data!.rows, row.id).some((r) => r.action === 'block' && r.enabled) ? 'refused' : 'logged'} as well, so change the ${names.length === 1 ? 'rule' : 'rules'} first.` : tokenConfigs.remove!.warning as string;
  } } };
  return (
    <>
      <ResourceCard def={guarded} zone={zone} onOpen={(id) => setOpen({ kind: 'config', id })} toolbar={configs.query.data && <Button kind={used.length ? undefined : 'primary'} onClick={() => setOpen({ kind: 'config' })}><Plus size={15} /> Add configuration</Button>} />
      {(used.length > 0 || !!rules.query.data?.rows.length) && (
        <>
          <ResourceCard def={tokenRules} zone={zone} onOpen={(id) => setOpen({ kind: 'rule', id })} toolbar={rules.query.data && <Button kind="primary" disabled={!used.length} onClick={() => setOpen({ kind: 'rule' })}><Plus size={15} /> Add rule</Button>} />
          <div className="note-box"><Info size={16} /><div>If several rules cover an endpoint, only the first one applies. For new policies, Cloudflare recommends custom rules, which can also look at the claims of a token. <button type="button" className="link go" onClick={() => go('zones', zone.id, 'security', 'waf')}>Go to custom rules</button></div></div>
        </>
      )}
      {open?.kind === 'config' && <ConfigDialog zone={zone} config={find<Config>(configs.query.data?.rows)} onClose={close} />}
      {open?.kind === 'rule' && <RuleDialog zone={zone} rule={find<Rule>(rules.query.data?.rows)} configs={used as unknown as Config[]} onClose={close} />}
    </>
  );
}

const ELSEWHERE = (what: string) => `This ${what} was changed elsewhere after you opened it. Close this window and open it again, so that the other change is not lost.`;

/* ---------- Where tokens are, and their keys ---------- */

function ConfigDialog({ zone, config: opened, onClose }: { zone: Zone; config?: Config; onClose: () => void }) {
  // Stays as it was opened, so that a change from elsewhere is noticed and not undone.
  const [config, setConfig] = useState(opened);
  const list = useResource(tokenConfigs, zone);
  const known = config?.credentials?.keys ?? [];
  const [title, setTitle] = useState(config?.title ?? '');
  const [description, setDescription] = useState(config?.description ?? '');
  /** A source that this form cannot show stays as text. */
  const [sources, setSources] = useState<(TokenSource | string)[]>(() => config?.token_sources.map((s) => readSource(s) ?? s) ?? [{ kind: 'headers', name: 'authorization' }]);
  const [start] = useState(() => (known.length ? keysText(known) : ''));
  const [text, setText] = useState(start);
  const [problem, setProblem] = useState('');
  const [tries, setTries] = useState(0);
  const path = `/zones/${zone.id}/${tokenConfigs.path}`;
  const save = useAction(async ({ body, keys }: { body: Row; keys?: Key[] }) => {
    if (!config) return call({ method: 'POST', path, body: { ...body, token_type: 'JWT', credentials: { keys } } });
    const now = (await list.reload()).rows.find((r) => r.id === config.id);
    if (!now) throw new Error('This configuration is no longer there. It may have been deleted elsewhere.');
    if (changedSince(config as unknown as Row, now, { ...body, ...(keys && { credentials: 0 }) }, {})) throw new Error(ELSEWHERE('configuration'));
    if (Object.keys(body).length) {
      await call({ method: 'PATCH', path: `${path}/${enc(config.id)}`, body });
      setConfig({ ...config, ...body });
    }
    if (keys) await call({ method: 'PATCH', path: `${path}/${enc(config.id)}/credentials`, body: { keys } });
  }, { success: config ? 'Configuration saved' : 'Configuration added', refresh: [list.key], needs: EDIT, inline: true, onDone: onClose });

  let found: ReturnType<typeof readKeys> | undefined;
  try { found = readKeys(text, known); } catch { /* Shown when it is sent. */ }
  const change = (next: (TokenSource | string)[]) => { setProblem(''); setSources(next); };
  const submit = async () => {
    setTries((n) => n + 1);
    setProblem('');
    save.reset();
    let keys: Key[];
    const wrong = !title.trim() ? 'Name is required.' : sources.map((s) => (typeof s === 'string' ? null : sourceProblem(s))).find(Boolean);
    try {
      if (wrong) throw new Error(wrong);
      keys = readKeys(text, known).keys;
    } catch (e) {
      return setProblem((e as Error).message);
    }
    const token_sources = [...new Set(sources.map((s) => (typeof s === 'string' ? s : sourceText(s))))];
    const all = { title: title.trim(), description: description.trim(), token_sources };
    if (!config) return save.mutate({ body: all, keys });
    const body = Object.fromEntries(Object.entries(all).filter(([name, value]) => JSON.stringify(value) !== JSON.stringify((config as unknown as Row)[name] ?? '')));
    const changed = text !== start && JSON.stringify(keys) !== JSON.stringify(known);
    if (!Object.keys(body).length && !changed) return onClose();
    const gone = known.filter((k) => !keys.some((n) => n.kid === k.kid && n.alg === k.alg));
    if (changed && gone.length && !(await ask({ title: `Remove ${many(gone.length, 'key')}?`, body: <>Tokens that were signed with {gone.length === 1 ? 'this key' : 'these keys'} are no longer valid.{gone.slice(0, 6).map((k) => <div key={`${k.kid} ${k.alg}`} className="mono">{k.kid}</div>)}</>, action: 'Remove and save' }))) return;
    save.mutate({ body, keys: changed ? keys : undefined });
  };
  return (
    <Dialog wide title={config ? `Edit ${config.title}` : 'Add token configuration'} onClose={onClose} onSubmit={submit} footer={<><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending}>{config ? 'Save' : 'Add configuration'}</Button></>}>
      <div className="shield-two">
        <Field label="Name"><input value={title} maxLength={50} autoComplete="off" placeholder="Customer sign-in" onChange={(e) => { setProblem(''); setTitle(e.target.value); }} /></Field>
        <Field label="Description (optional)"><input value={description} maxLength={500} autoComplete="off" onChange={(e) => setDescription(e.target.value)} /></Field>
      </div>
      <div className="field" role="group" aria-label="Where the token is">
        <span>Where the token is</span>
        {sources.map((s, i) => (
          <div key={i} className="shield-source">
            {typeof s === 'string' ? <span className="mono small break">{s}</span> : (
              <>
                <select aria-label={`Kind of place ${i + 1}`} value={s.kind} onChange={(e) => change(sources.map((x, n) => (n === i ? { ...s, kind: e.target.value as TokenSource['kind'] } : x)))}><option value="headers">Header</option><option value="cookies">Cookie</option></select>
                <input aria-label={`Name of place ${i + 1}`} value={s.name} spellCheck={false} autoComplete="off" onChange={(e) => change(sources.map((x, n) => (n === i ? { ...s, name: e.target.value } : x)))} />
              </>
            )}
            {sources.length > 1 && <IconButton label={`Remove place ${i + 1}`} onClick={() => change(sources.filter((_, n) => n !== i))}><X size={15} /></IconButton>}
          </div>
        ))}
        {sources.length < MAX_SOURCES && <button type="button" className="link go small" style={{ alignSelf: 'flex-start' }} onClick={() => change([...sources, { kind: 'headers', name: '' }])}>Add another place</button>}
        <span className="hint">A valid token in one of these places is enough. The word Bearer may stand in front of it.</span>
      </div>
      <Field label="Keys of your identity provider" hint="Open the address that your provider calls JWKS, and paste all of its text. Cloudflare does not load it again, so update the keys here before your provider changes them.">
        <textarea rows={8} value={text} spellCheck={false} placeholder={'{"keys": [{"kty": "RSA", "kid": "…", "alg": "RS256", "n": "…", "e": "AQAB"}]}'} onChange={(e) => { setProblem(''); setText(e.target.value); }} />
      </Field>
      {found && <div className="inset small"><div>{many(found.keys.length, 'key')}: {found.keys.map((k) => `${k.kid} (${k.alg})`).join(', ')}</div>{found.notes.map((n) => <div key={n} className="muted">{n}</div>)}</div>}
      {known.some((k) => k.kty === 'oct') && <p className="small muted">Cloudflare never shows a shared secret again. Leave out “k” to keep it.</p>}
      <FormError error={problem || save.error} attempt={tries} />
    </Dialog>
  );
}

/* ---------- Rules ---------- */

/** A list to choose from, with a filter once it is long. */
function Choices({ label, options, chosen, onChange, hint }: { label: string; options: [id: string, text: string][]; chosen: string[]; onChange: (ids: string[]) => void; hint?: string }) {
  const [text, setText] = useState('');
  const shown = options.filter(([, name]) => name.toLowerCase().includes(text.toLowerCase().trim()));
  return (
    <div className="field" role="group" aria-label={label}>
      <span>{label}</span>
      {options.length > 8 && <SearchBox value={text} onChange={setText} placeholder={`Filter ${label.toLowerCase()}`} />}
      <div className="checks">
        {shown.map(([id, name]) => <label key={id}><input type="checkbox" checked={chosen.includes(id)} onChange={(e) => onChange(e.target.checked ? [...chosen, id] : chosen.filter((c) => c !== id))} /> <span className="break">{name}</span></label>)}
        {!shown.length && <span className="hint" style={{ padding: 6 }}>{options.length ? 'Nothing matches.' : 'There is nothing to choose yet.'}</span>}
      </div>
      {hint && <span className="hint">{hint}</span>}
    </div>
  );
}

function RuleDialog({ zone, rule: opened, configs, onClose }: { zone: Zone; rule?: Rule; configs: Config[]; onClose: () => void }) {
  const [rule] = useState(opened);
  const list = useResource(tokenRules, zone);
  const operations = useOperations(zone);
  const [title, setTitle] = useState(rule?.title ?? '');
  const [description, setDescription] = useState(rule?.description ?? '');
  const [hosts, setHosts] = useState(() => hostsOf(rule?.selector));
  const [excluded, setExcluded] = useState(() => excludedOf(rule?.selector));
  const [policy, setPolicy] = useState<Policy | null>(() => (rule ? readPolicy(rule.expression) : { configs: configs.slice(0, 1).map((c) => c.id), all: false, optional: false, preflight: true }));
  const [expression, setExpression] = useState(rule?.expression ?? '');
  const [action, setAction] = useState(rule?.action ?? 'log');
  const [enabled, setEnabled] = useState(rule?.enabled ?? true);
  const [problem, setProblem] = useState('');
  const [tries, setTries] = useState(0);
  const path = `/zones/${zone.id}/${tokenRules.path}`;
  const save = useAction(async (body: Row) => {
    if (!rule) return call({ method: 'POST', path, body });
    const now = (await list.reload()).rows.find((r) => r.id === rule.id);
    if (!now) throw new Error('This rule is no longer there. It may have been deleted elsewhere.');
    if (changedSince(rule as unknown as Row, now, body, {})) throw new Error(ELSEWHERE('rule'));
    return call({ method: 'PATCH', path: `${path}/${enc(rule.id)}`, body });
  }, { success: rule ? 'Rule saved' : 'Rule added', refresh: [list.key], needs: EDIT, inline: true, onDone: onClose });

  const pick = (patch: Partial<Policy>) => { setProblem(''); setPolicy({ ...policy!, ...patch }); };
  const names = new Map(configs.map((c) => [c.id, c.title]));
  const submit = async () => {
    setTries((n) => n + 1);
    save.reset();
    const wrong = !title.trim() ? 'Name is required.' : !hosts.length && (!rule || hostsOf(rule.selector).length) ? 'Choose at least one host.' : policy ? !policy.configs.length && 'Choose at least one token configuration.' : !expression.trim() && 'The expression is required.';
    setProblem(wrong || '');
    if (wrong) return;
    // What the form did not change goes back as it was, also if it is written in another way.
    const same = (a: string[], b: string[]) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
    const reach = rule && same(hosts, hostsOf(rule.selector)) && same(excluded, excludedOf(rule.selector)) ? rule.selector : selectorOf(hosts, excluded);
    const before = rule && readPolicy(rule.expression);
    const all: Row = { title: title.trim(), description: description.trim(), action, enabled, expression: policy ? (before && policyText(before) === policyText(policy) ? rule.expression : policyText(policy)) : expression.trim(), selector: reach };
    const body = rule ? Object.fromEntries(Object.entries(all).filter(([name, value]) => JSON.stringify(value) !== JSON.stringify((rule as unknown as Row)[name] ?? ''))) : all;
    if (!Object.keys(body).length) return onClose();
    const blocks = action === 'block' && enabled, blocked = rule?.action === 'block' && rule.enabled;
    if (blocks && (!blocked || body.expression || body.selector) && !(await ask({ title: 'Block requests without a valid token?', body: `Cloudflare refuses them at ${hosts.length ? listed(hosts) : 'every endpoint of this rule'}${excluded.length ? `, except at ${many(excluded.length)}` : ''}. Apps that send no token, or an old one, stop working. This also covers endpoints that you save there later. Sign-in and token addresses have to be left out, or nobody can get a token.`, action: 'Block requests' }))) return;
    if (blocked && !blocks && !(await ask({ title: 'Stop blocking requests?', body: 'Requests without a valid token reach your server again.', action: 'Stop blocking' }))) return;
    save.mutate(body);
  };
  const covered = operations.data?.filter((o) => hosts.includes(o.host)) ?? [];
  const left = covered.filter((o) => !excluded.includes(o.operation_id)).length;
  return (
    <Dialog wide title={rule ? `Edit ${rule.title}` : 'Add token rule'} onClose={onClose} onSubmit={submit} footer={<><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending}>{rule ? 'Save' : 'Add rule'}</Button></>}>
      <div className="shield-two">
        <Field label="Name"><input value={title} maxLength={50} autoComplete="off" placeholder="Signed-in customers only" onChange={(e) => { setProblem(''); setTitle(e.target.value); }} /></Field>
        <Field label="Description (optional)"><input value={description} maxLength={500} autoComplete="off" onChange={(e) => setDescription(e.target.value)} /></Field>
      </div>
      <Async query={operations} needs={NEEDS} bare rows={3}>
        {(all) => (
          <div className="shield-two">
            <Choices label="Hosts" options={[...new Set([...hosts, ...all.map((o) => o.host)])].sort().map((h) => [h, h])} chosen={hosts} onChange={(h) => { setProblem(''); setHosts(h); }} hint={hosts.length ? `Covers ${many(left)} that ${left === 1 ? 'is' : 'are'} saved, and all that you save there later.` : 'Hosts of your saved endpoints.'} />
            <Choices label="Endpoints to leave out" options={[...covered.map((o): [string, string] => [o.operation_id, `${o.method} ${o.endpoint}${hosts.length > 1 ? ` (${o.host})` : ''}`]), ...excluded.filter((id) => !covered.some((o) => o.operation_id === id)).map((id): [string, string] => [id, all.find((o) => o.operation_id === id)?.endpoint ?? id])]} chosen={excluded} onChange={setExcluded} hint="Such as the ones where people sign in and get their token." />
          </div>
        )}
      </Async>
      {policy ? (
        <>
          <Choices label="Accept tokens of" options={[...new Set([...configs.map((c) => c.id), ...policy.configs])].map((id) => [id, names.get(id) ?? id])} chosen={policy.configs} onChange={(ids) => pick({ configs: ids })} />
          {policy.configs.length > 1 && <Segmented label="How many tokens" options={[['any', 'One of them is enough'], ['all', 'All of them are needed']]} value={policy.all ? 'all' : 'any'} onChange={(v) => pick({ all: v === 'all' })} />}
          <div className="row between"><div><div>Let requests without a token through</div><div className="small muted">Only tokens that are not valid count then.</div></div><Switch label="Let requests without a token through" checked={policy.optional} onChange={(optional) => pick({ optional })} /></div>
          <div className="row between"><div><div>Let OPTIONS requests through</div><div className="small muted">Web browsers send them first, and never with a token.</div></div><Switch label="Let OPTIONS requests through" checked={policy.preflight} onChange={(preflight) => pick({ preflight })} /></div>
        </>
      ) : <Field label="Expression" hint="More detailed than this form can show. The action applies to requests for which it is false."><textarea rows={3} value={expression} spellCheck={false} onChange={(e) => { setProblem(''); setExpression(e.target.value); }} /></Field>}
      <div className="row between"><div><div>Action</div><div className="small muted">For requests that do not pass.</div></div><Segmented label="Action" options={[['log', 'Log'], ['block', 'Block']]} value={action} onChange={setAction} /></div>
      <div className="row between"><div>Rule is on</div><Switch label="Rule is on" checked={enabled} onChange={setEnabled} /></div>
      <FormError error={problem || save.error} attempt={tries} />
    </Dialog>
  );
}
