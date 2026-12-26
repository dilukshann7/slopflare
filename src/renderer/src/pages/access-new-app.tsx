import { Plus } from 'lucide-react';
import { useState } from 'react';
import { NEW_APP, newAppBody, newProblem, placesOf, type App, type NewApp as Draft, type NewKind } from '../lib/access-apps';
import { linesProblem, notesOf, rulesOf, saysPolicy, saysState, stateOf, toRules, type Policy } from '../lib/access-rules';
import { useAccount } from '../lib/account';
import { call, useAction } from '../lib/api';
import { go } from '../lib/route';
import { ask, Async, Button, Dialog, Field, FormError } from '../ui/kit';
import { RevealDialog, useResource, type Revealed } from '../ui/resource';
import { TargetPicker } from './access-app-settings';
import { APPS_NEED, linesOf, LISTS, Notes, PolicyLine, RulesForm, useRuleNames, WhoGetsIn } from './access-parts';

const KINDS: [id: NewKind, label: string, about: string][] = [
  ['public', 'Website or app', 'On a domain of this account'],
  ['private', 'Private address', 'An IP address or name in your own network'],
  ['oidc', 'SaaS app with OpenID', 'People sign in there through Cloudflare'],
  ['saml', 'SaaS app with SAML', 'The same for services that use SAML'],
  ['infrastructure', 'Servers over SSH', 'Without SSH keys, with the Cloudflare client'],
  ['browser', 'Terminal in the browser', 'SSH, VNC or Remote Desktop without a program'],
  ['bookmark', 'Link', 'Only a tile in the app launcher'],
];
const NAMES: Record<NewKind, string> = { public: 'Company wiki', private: 'Office printer', oidc: 'Time sheets', saml: 'Time sheets', infrastructure: 'Production servers', browser: 'Build server', bookmark: 'Canteen menu' };
/** What the other side needs next, after the application is there. */
const AFTER: Record<NewKind, string> = { public: 'overview', private: 'overview', oidc: 'connection', saml: 'connection', infrastructure: 'connection', browser: 'policies', bookmark: 'overview' };

/** The button above the list of applications. */
export function AddApp() {
  const [open, setOpen] = useState(false), [secret, setSecret] = useState<{ id: string; values: Revealed[] } | null>(null);
  return (
    <>
      <Button kind="primary" onClick={() => setOpen(true)}><Plus size={15} /> Add application</Button>
      {open && <NewAppDialog onClose={() => setOpen(false)} onMade={(app, kind) => {
        setOpen(false);
        const { client_id: id, client_secret: text } = app.saas_app ?? {};
        if (kind === 'oidc' && text) setSecret({ id: app.id, values: [['Client ID', String(id ?? '')], ['Client secret', String(text)]] });
        else go('access', 'apps', app.id, AFTER[kind]);
      }} />}
      {secret && <RevealDialog title="Enter these at the other service" values={secret.values} onClose={() => { const { id } = secret; setSecret(null); setTimeout(() => go('access', 'apps', id, 'connection')); }} />}
    </>
  );
}

function NewAppDialog({ onMade, onClose }: { onMade: (app: App, kind: NewKind) => void; onClose: () => void }) {
  const account = useAccount(), apps = useResource(LISTS.apps), shared = useResource(LISTS.policies).query, rows = (shared.data?.rows ?? []) as Policy[];
  const [a, setA] = useState<Draft>(NEW_APP), set = (next: Partial<Draft>) => setA({ ...a, ...next }), servers = a.kind === 'infrastructure';
  /** Servers cannot use shared policies, so theirs is made here. */
  const [lines, setLines] = useState(() => linesOf()), own = { include: toRules(lines.include), require: toRules(lines.require), exclude: toRules(lines.exclude) };
  const policies: Policy[] = servers ? [{ name: 'Allowed people', decision: 'allow', ...own }] : a.policies.flatMap((id, i) => { const p = rows.find((r) => r.id === id); return p ? [{ ...p, precedence: i + 1 }] : []; });
  const names = useRuleNames(rulesOf([...rows, ...policies])), [wrong, setWrong] = useState<string | null>(null), [attempt, setAttempt] = useState(0), state = stateOf(policies, names);
  const save = useAction(async () => {
    const { rows: now } = await apps.reload(), body = newAppBody(a, own), uris = placesOf(body as App).map((p) => p.uri).filter(Boolean);
    const twin = a.kind !== 'bookmark' && (now as App[]).find((x) => x.type !== 'bookmark' && placesOf(x).some((p) => p.uri && uris.includes(p.uri)));
    if (twin) throw new Error(`${twin.name || 'Another application'} already protects this address. Open that one to change who gets in.`);
    const { result } = await call<App>({ method: 'POST', path: `/accounts/${account.id}/access/apps`, body });
    if (!result?.id) throw new Error('Cloudflare did not say which application it made. Look at the list before you try it again.');
    onMade(result, a.kind);
  }, { success: 'Application added', refresh: [apps.key], needs: APPS_NEED, inline: true });
  const submit = async () => {
    if (save.isPending) return;
    const text = newProblem(a) ?? (servers ? (!lines.include.length ? 'Say who may connect.' : linesProblem([...lines.include, ...lines.require, ...lines.exclude])) : null);
    setAttempt((n) => n + 1);
    setWrong(text);
    if (text) return;
    const everybody = a.kind === 'bookmark' && !policies.length, live = a.kind === 'public' || a.kind === 'browser';
    if (!everybody && (state !== 'limited' || live)) {
      const yes = await ask({
        title: `Add ${a.name.trim()}?`, action: 'Add application', safe: state === 'limited',
        body: <div className="stack tight"><p>{state === 'limited' ? policies.map((p) => saysPolicy(p, names)).join(' ') : saysState(policies, names)[2]}</p>{live && <p>{a.address.trim()} asks for a sign-in at once. Programs that call it, such as webhooks, stop working unless a policy lets them in.</p>}</div>,
      });
      if (!yes) return;
    }
    save.mutate();
  };
  return (
    <Dialog wide title="Add application" stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={submit} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending}>Add application</Button></>}>
      <div className="ac-kinds" role="group" aria-label="What it is">{KINDS.map(([id, label, about]) => <button key={id} type="button" aria-pressed={a.kind === id} onClick={() => setA({ ...a, kind: id, address: ['public', 'browser'].includes(id) && ['public', 'browser'].includes(a.kind) ? a.address : '' })}><b>{label}</b><span className="small muted">{about}</span></button>)}</div>
      <Field label="Name"><input value={a.name} placeholder={NAMES[a.kind]} autoComplete="off" onChange={(e) => set({ name: e.target.value })} /></Field>
      {a.kind === 'browser' && <Field label="What opens in the browser"><select value={a.protocol} onChange={(e) => set({ protocol: e.target.value as Draft['protocol'] })}><option value="ssh">SSH</option><option value="vnc">VNC</option><option value="rdp">Remote Desktop (RDP)</option></select></Field>}
      {(a.kind === 'public' || a.kind === 'browser') && <Field label="Address" hint={a.kind === 'browser' ? (a.protocol === 'rdp' ? 'A whole hostname on a domain of this account, with a DNS record. It may point anywhere, because Cloudflare does not use it.' : 'A whole hostname that a tunnel of yours leads to the server.') : 'On a domain of this account. It may have a path, such as example.com/admin, and * stands for any text.'}><input value={a.address} placeholder={a.kind === 'browser' ? 'ssh.example.com' : 'wiki.example.com'} spellCheck={false} onChange={(e) => set({ address: e.target.value })} /></Field>}
      {a.kind === 'bookmark' && <Field label="Address" hint="Access does not protect this address. It only gets a tile."><input value={a.address} placeholder="https://app.example.com" spellCheck={false} onChange={(e) => set({ address: e.target.value })} /></Field>}
      {a.kind === 'private' && <div className="rule-fields"><Field label="Address" hint="An IP address, a range or a private hostname. A tunnel or Mesh node has to lead there, and people need the Cloudflare client."><input value={a.address} placeholder="10.0.4.12" spellCheck={false} onChange={(e) => set({ address: e.target.value })} /></Field><Field label="Port (optional)" hint="One port or a range. Empty means all."><input value={a.port} placeholder="443" onChange={(e) => set({ port: e.target.value })} /></Field></div>}
      {a.kind === 'saml' && <><Field label="Entity ID of the other service" hint="It stands in its settings for single sign-on."><input value={a.entity} placeholder="https://time.example.net" spellCheck={false} onChange={(e) => set({ entity: e.target.value })} /></Field><Field label="Its address for answers" hint="Also called ACS or consumer service URL."><input value={a.consumer} placeholder="https://time.example.net/saml/acs" spellCheck={false} onChange={(e) => set({ consumer: e.target.value })} /></Field></>}
      {a.kind === 'oidc' && <Field label="Redirect addresses of the other service" hint="One per line. Also called callback URL."><textarea rows={2} value={a.redirects} placeholder="https://time.example.net/oauth/callback" spellCheck={false} onChange={(e) => set({ redirects: e.target.value })} /></Field>}
      {(servers || (a.kind === 'browser' && a.protocol === 'rdp')) && <><TargetPicker chosen={a.targets} onChange={(targets) => set({ targets })} /><Field label="Port (optional)" hint={`Without one, ${servers ? 22 : 3389}.`}><input inputMode="numeric" value={a.port} placeholder={servers ? '22' : '3389'} onChange={(e) => set({ port: e.target.value })} /></Field></>}
      {servers ? (
        <>
          <Field label="User names on the server" hint="One per line. People can sign in as one of these."><textarea rows={2} value={a.users} placeholder="ubuntu" spellCheck={false} onChange={(e) => set({ users: e.target.value })} /></Field>
          <RulesForm lines={lines} decision="allow" onChange={setLines} />
        </>
      ) : (
        <section className="rule-part">
          <div><h3>{a.kind === 'bookmark' ? 'Who sees it' : 'Who may open it'}</h3><p className="small muted">{rows.length || !shared.data ? 'Choose from your policies. You can also make a new one afterwards.' : 'You have no policy yet. Add the application first, then make one there.'}</p></div>
          {!shared.data && <Async query={shared} rows={2} bare needs={APPS_NEED}>{() => null}</Async>}
          {rows.length > 0 && <div className="ac-choose">{rows.map((p) => <PolicyLine key={p.id} policy={p} names={names}><Button kind={a.policies.includes(p.id!) ? 'primary' : undefined} aria-pressed={a.policies.includes(p.id!)} aria-label={`${a.policies.includes(p.id!) ? 'Do not use' : 'Use'} ${p.name}`} onClick={() => set({ policies: a.policies.includes(p.id!) ? a.policies.filter((id) => id !== p.id) : [...a.policies, p.id!] })}>{a.policies.includes(p.id!) ? 'Chosen' : 'Use'}</Button></PolicyLine>)}</div>}
        </section>
      )}
      <section className="ac-preview" aria-live="polite">
        <h3>In plain words</h3>
        <WhoGetsIn policies={servers && !lines.include.some((l) => l.values.length || l.was.length || Object.keys(l.parts).length) ? [] : policies} names={names} bookmark={a.kind === 'bookmark'} />
        {servers && <Notes list={notesOf(policies[0], names).filter((n) => n.level === 'warn')} />}
        {a.kind === 'oidc' && <p className="small muted">The client secret is shown once, right after this.</p>}
      </section>
      <FormError error={wrong ?? save.error} attempt={attempt} />
    </Dialog>
  );
}
