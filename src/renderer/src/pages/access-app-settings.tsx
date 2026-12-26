import { LogOut, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { SECTIONS } from '../data/resources';
import { PAGES } from '../data/trust';
import { addressProblem, canEditPlace, corsBody, corsMode, corsProblem, deletedApp, EMPTY_PLACE, has, isBuiltIn, isClosed, METHODS, placeProblem, placesOf, placeWords, portProblem, SAME_SITE, saasValues, targetsOf, toCors, toDraft, toPlace, withPlaces, type App, type CorsMode, type Draft } from '../lib/access-apps';
import { AUTHENTICATORS, loginName, MFA_TIMES, sessionChoice, sessionChoices, SSH_AUTHENTICATORS, timeWords } from '../lib/access-rules';
import { useAccount } from '../lib/account';
import { bridge, call, CfError, enc, get, useAction, useApi } from '../lib/api';
import { ago, dateTime } from '../lib/format';
import { leave } from '../lib/leave';
import { assign, type BlockPage } from '../lib/login-pages';
import { useOrganization } from '../lib/organization';
import type { Row } from '../lib/resource';
import { go } from '../lib/route';
import type { WorkerScript } from '../lib/types';
import { ask, Async, Button, Card, Dialog, Empty, Field, FormError, IconButton, Switch } from '../ui/kit';
import { useResource } from '../ui/resource';
import { CopyLine, useSaveApp, type AppTabProps } from './access-app-parts';
import { APPS_NEED, LISTS, MfaFields, SwitchLine } from './access-parts';

/** One setting with its state in words. */
const Line = ({ title, children, control }: { title: string; children: ReactNode; control?: ReactNode }) => <div className="setting"><div className="grow"><h3>{title}</h3><p className="break">{children}</p></div>{control}</div>;
const Change = ({ what, app, onClick, label = 'Change' }: { what: string; app: App; onClick: () => void; label?: string }) => !isClosed(app) && <Button aria-label={`${label}: ${what}`} onClick={onClick}><Pencil size={14} /> {label}</Button>;

/** A window that changes a part of an application. */
function EditApp({ app, title, action = 'Save', success = 'Changes saved', wide, problem, change, sure, onClose, children }: { app: App; title: string; action?: string; success?: string; wide?: boolean; problem?: () => string | null; /** Null if nothing was changed. */ change: () => Row | null; sure?: () => Promise<boolean>; onClose: () => void; children: ReactNode }) {
  // As it was when the window opened: it may be loaded again meanwhile, and then the entered values belong to the old one.
  const [opened] = useState(app), [wrong, setWrong] = useState<string | null>(null), [attempt, setAttempt] = useState(0), save = useSaveApp(opened.id, success, { inline: true, dialog: true, onDone: onClose });
  const submit = async () => {
    if (save.isPending) return;
    const text = problem?.() ?? null;
    setAttempt((n) => n + 1);
    setWrong(text);
    if (text) return;
    const next = change();
    if (!next) return onClose();
    if (!sure || (await sure())) save.mutate({ change: next, seen: opened });
  };
  return (
    <Dialog wide={wide} title={title} stay={save.isPending} onClose={() => { if (!save.isPending) onClose(); }} onSubmit={submit} footer={<><Button disabled={save.isPending} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={save.isPending}>{action}</Button></>}>
      {children}
      <FormError error={wrong ?? save.error} attempt={attempt} />
    </Dialog>
  );
}
/** A switch that is saved at once. */
function AppSwitch({ app, name, title, on, off, warn, normally = false }: { app: App; name: string; title: string; on: string; off: string; /** Asked before switching. */ warn?: (on: boolean) => string | undefined; /** What Cloudflare does if nothing is set. */ normally?: boolean }) {
  const save = useSaveApp(app.id, 'Changes saved'), checked = (app[name] as boolean | undefined) ?? normally;
  if (!has(app, name)) return null;
  const flip = async (next: boolean) => {
    const text = warn?.(next);
    if (!text || (await ask({ title: `${next ? 'Turn on' : 'Turn off'}: ${title}?`, body: text, action: next ? 'Turn on' : 'Turn off', safe: next }))) save.mutate({ change: { [name]: next }, seen: app });
  };
  return <Line title={title} control={<Switch label={title} checked={checked} disabled={save.isPending || isClosed(app)} onChange={flip} />}>{checked ? on : off}</Line>;
}
const words = (list: string[]) => (list.length < 2 ? (list[0] ?? '') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`);

/* ---------- Login ---------- */

type Part = 'methods' | 'session' | 'mfa' | null;
export function AppLogin({ app }: AppTabProps) {
  const [open, setOpen] = useState<Part>(null), close = () => setOpen(null), logins = useResource(LISTS.logins).query.data?.rows, { data: organization } = useOrganization();
  const chosen: string[] = app.allowed_idps ?? [], one = chosen.length === 1, mfa = app.mfa_config as Row | undefined, servers = app.type === 'infrastructure';
  const name = (id: string) => { const login = logins?.find((l) => l.id === id); return login ? loginName(login) : logins ? 'one that no longer exists' : '…'; };
  return (
    <>
      <Card>
        {has(app, 'allowed_idps') && <Line title="Login methods" control={<Change what="login methods" app={app} onClick={() => setOpen('methods')} />}>{chosen.length ? `People choose from ${words(chosen.map(name))}.` : 'People can choose from all login methods of your account, also from those that you add later.'}</Line>}
        {has(app, 'auto_redirect_to_identity') && (one || app.auto_redirect_to_identity
          ? <AppSwitch app={app} name="auto_redirect_to_identity" title="Go straight to the login" on={`People do not see the page with the login methods and go to ${one ? name(chosen[0]) : 'the only one'} at once.`} off="People see the page with the login methods first." />
          : <Line title="Go straight to the login">Choose exactly one login method above, then people can skip the page where they pick one.</Line>)}
        {has(app, 'session_duration') && <Line title={servers ? 'Longest connection' : 'Ask to sign in again after'} control={<Change what="session" app={app} onClick={() => setOpen('session')} />}>{app.session_duration ? `${timeWords(app.session_duration).replace(/^./, (c) => c.toUpperCase())}. ${servers ? 'Then the connection ends.' : 'A policy can say something else for its people.'}` : 'As Cloudflare does it: after one day.'}</Line>}
        {has(app, 'allow_authenticate_via_warp') && <AppSwitch app={app} name="allow_authenticate_via_warp" title="Sign in with the Cloudflare client" normally={!!organization?.allow_authenticate_via_warp} on="Who is signed in to the client on their device gets in without another sign-in." off="People sign in here, also with the client on their device." />}
        {has(app, 'mfa_config') && <Line title="Second factor from Access" control={<Change what="second factor" app={app} onClick={() => setOpen('mfa')} />}>{mfa?.mfa_disabled ? 'Access never asks for one here.' : mfa?.allowed_authenticators?.length ? `Access asks for one: ${words(mfa.allowed_authenticators.map((id: string) => [...AUTHENTICATORS, ...SSH_AUTHENTICATORS].find(([a]) => a === id)?.[1].toLowerCase() ?? id))}. It counts for ${timeWords(mfa.session_duration) || 'the usual time'}.` : `As your account does it: ${organization?.mfa_required_for_all_apps ? 'Access asks for one.' : 'Access does not ask for one.'}`}</Line>}
      </Card>
      <p className="small muted">New login methods are added under <button type="button" className="link" onClick={() => go('access', 'login-methods')}>Login methods</button>.</p>
      {open === 'methods' && <MethodsDialog app={app} logins={logins ?? []} onClose={close} />}
      {open === 'session' && <SessionDialog app={app} onClose={close} />}
      {open === 'mfa' && <MfaDialog app={app} onClose={close} />}
    </>
  );
}

function MethodsDialog({ app, logins, onClose }: { app: App; logins: Row[]; onClose: () => void }) {
  const start: string[] = app.allowed_idps ?? [], [all, setAll] = useState(!start.length), [chosen, setChosen] = useState(start);
  const next = all ? [] : chosen, same = JSON.stringify([...next].sort()) === JSON.stringify([...start].sort());
  return (
    <EditApp app={app} title="Login methods" problem={() => (!all && !chosen.length ? 'Choose at least one login method.' : null)} onClose={onClose}
      // Going straight to the login only works with a single method.
      change={() => (same ? null : { allowed_idps: next, ...(app.auto_redirect_to_identity && next.length !== 1 ? { auto_redirect_to_identity: false } : {}) })}
      sure={() => ask({ title: 'Change the login methods?', body: 'People who sign in with a method that is no longer there cannot get in any more, unless they also have one of the others with the same email address.', action: 'Save', safe: true })}>
      <SwitchLine title="All login methods of the account" about="Also those that you add later." checked={all} onChange={setAll} />
      {!all && <div className="field" role="group" aria-label="Login methods"><span>Only these</span><div className="checks">{logins.map((l) => <label key={l.id}><input type="checkbox" checked={chosen.includes(l.id)} onChange={() => setChosen(chosen.includes(l.id) ? chosen.filter((c) => c !== l.id) : [...chosen, l.id])} /> {loginName(l)}</label>)}</div></div>}
      {!all && app.auto_redirect_to_identity && chosen.length !== 1 && <p className="small muted">People then see a page where they pick one of them.</p>}
    </EditApp>
  );
}
function SessionDialog({ app, onClose }: { app: App; onClose: () => void }) {
  const start = sessionChoice(app.session_duration) || '24h', [value, setValue] = useState(start), servers = app.type === 'infrastructure';
  return (
    <EditApp app={app} title={servers ? 'Longest connection' : 'Ask to sign in again'} change={() => (value === start ? null : { session_duration: value })} onClose={onClose}>
      <Field label={servers ? 'End a connection after' : 'Ask to sign in again after'} hint={servers ? 'A connection that is open so long is cut, and people connect again.' : 'Then Access checks the policies again. People who are still signed in to your account come through without noticing.'}><select value={value} onChange={(e) => setValue(e.target.value)}>{sessionChoices(app.session_duration).filter(([id]) => !servers || id !== '0s').map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field>
    </EditApp>
  );
}
function MfaDialog({ app, onClose }: { app: App; onClose: () => void }) {
  const was = app.mfa_config as Row | undefined, servers = app.type === 'infrastructure';
  const [value, setValue] = useState<'same' | 'own' | 'off'>(was?.mfa_disabled ? 'off' : was?.allowed_authenticators?.length ? 'own' : 'same'), [ways, setWays] = useState<string[]>(was?.allowed_authenticators ?? [(servers ? SSH_AUTHENTICATORS : AUTHENTICATORS)[0][0]]), [time, setTime] = useState(sessionChoice(was?.session_duration, MFA_TIMES) || '24h');
  const now = JSON.stringify([value, ways, time]), [start] = useState(now);
  return (
    <EditApp app={app} title="Second factor from Access" problem={() => (value === 'own' && !ways.length ? 'Choose at least one kind.' : null)} change={() => (now === start ? null : { mfa_config: value === 'same' ? null : value === 'off' ? { mfa_disabled: true } : { allowed_authenticators: ways, session_duration: time } })} onClose={onClose}
      sure={async () => value !== 'own' || ask({ title: 'Ask for a second factor?', body: 'People who have not set one up yet are asked to do so in the app launcher before they get in.', action: 'Save', safe: true })}>
      <MfaFields value={value} onChange={setValue} ways={ways} onWays={setWays} time={time} onTime={setTime} servers={servers} same="As your account does it" />
    </EditApp>
  );
}

/* ---------- Appearance ---------- */

export function AppLook({ app }: AppTabProps) {
  const [open, setOpen] = useState<'name' | 'logo' | 'tags' | 'refused' | null>(null), close = () => setOpen(null), pages = useResource(SECTIONS.access.find((d) => d.id === 'block-pages')!, undefined, !!app.custom_pages?.length).query.data?.rows as BlockPage[] | undefined;
  const page = (app.custom_pages as string[] | undefined)?.map((uid) => pages?.find((p) => p.uid === uid)).find((p) => p?.type === 'identity_denied');
  return (
    <>
      <Card title="In the app launcher">
        <Line title="Name" control={<Change what="name" app={app} label="Rename" onClick={() => setOpen('name')} />}>{app.name || 'It has no name.'}</Line>
        {has(app, 'app_launcher_visible') && <AppSwitch app={app} name="app_launcher_visible" title="Show in the app launcher" normally on="Everybody who may open it finds it there." off="People need to know the address. This does not protect anything." />}
        {has(app, 'logo_url') && <Line title="Logo" control={<Change what="logo" app={app} onClick={() => setOpen('logo')} />}>{app.logo_url ? <span className="mono">{app.logo_url}</span> : 'Cloudflare shows its own sign.'}</Line>}
        {has(app, 'tags') && <Line title="Tags" control={<Change what="tags" app={app} onClick={() => setOpen('tags')} />}>{app.tags?.length ? app.tags.join(', ') : 'None. With tags, people find applications faster.'}</Line>}
      </Card>
      {has(app, 'custom_pages') && (
        <Card title="When somebody is refused">
          <Line title="What they see" control={<Change what="page for people who are refused" app={app} onClick={() => setOpen('refused')} />}>{app.custom_deny_url ? <>They go to <span className="mono">{app.custom_deny_url}</span></> : page ? `Your page “${page.name}”` : app.custom_deny_message ? `Cloudflare’s page, with your text: “${app.custom_deny_message}”` : 'Cloudflare’s page, or the page that you chose for all applications.'}</Line>
          {has(app, 'custom_deny_url') && app.custom_non_identity_deny_url && <Line title="Refused without a sign-in">They go to <span className="mono">{app.custom_non_identity_deny_url}</span></Line>}
        </Card>
      )}
      {open === 'name' && <TextDialog app={app} name="name" title="Rename application" label="Name" action="Rename" needed onClose={close} />}
      {open === 'logo' && <TextDialog app={app} name="logo_url" title="Logo" label="Address of the picture (optional)" hint="It has to start with https://, and everybody has to be able to load it without signing in. Slopflare does not load it." placeholder="https://example.com/logo.png" check={httpsProblem} onClose={close} />}
      {open === 'tags' && <TagsDialog app={app} onClose={close} />}
      {open === 'refused' && <RefusedDialog app={app} onClose={close} />}
    </>
  );
}
const httpsProblem = (text: string) => (/^https:\/\/[^\s/]+\.[^\s]+$/.test(text) ? null : 'The address has to be complete and start with https://.');

function TextDialog({ app, name, title, label, hint, placeholder, action, needed, check, onClose }: { app: App; name: string; title: string; label: string; hint?: string; placeholder?: string; action?: string; needed?: boolean; check?: (text: string) => string | null; onClose: () => void }) {
  const start = String(app[name] ?? ''), [text, setText] = useState(start), value = text.trim();
  return (
    <EditApp app={app} title={title} action={action} problem={() => (needed && !value ? `${label} is required.` : value && check ? check(value) : null)} change={() => (value === start ? null : { [name]: value || null })} onClose={onClose}>
      <Field label={label} hint={hint}><input value={text} placeholder={placeholder} spellCheck={false} autoComplete="off" onChange={(e) => setText(e.target.value)} /></Field>
    </EditApp>
  );
}
function TagsDialog({ app, onClose }: { app: App; onClose: () => void }) {
  const query = useResource(SECTIONS.access.find((d) => d.id === 'tags')!).query, start: string[] = app.tags ?? [], [chosen, setChosen] = useState(start);
  return (
    <EditApp app={app} title="Tags" problem={() => (chosen.length > 25 ? 'An application can have up to 25 tags.' : null)} change={() => (JSON.stringify(chosen) === JSON.stringify(start) ? null : { tags: chosen })} onClose={onClose}>
      <Async query={query} rows={2} bare needs={APPS_NEED}>
        {({ rows }) => !rows.length ? <Empty title="There are no tags yet">Add one under Tags first.</Empty> : <div className="checks" role="group" aria-label="Tags">{rows.map((t) => <label key={t.name}><input type="checkbox" checked={chosen.includes(t.name)} onChange={() => setChosen(chosen.includes(t.name) ? chosen.filter((c) => c !== t.name) : [...chosen, t.name])} /> {t.name}</label>)}</div>}
      </Async>
    </EditApp>
  );
}
type Refused = 'cloudflare' | 'page' | 'address';
function RefusedDialog({ app, onClose }: { app: App; onClose: () => void }) {
  const query = useResource(SECTIONS.access.find((d) => d.id === 'block-pages')!).query, pages = (query.data?.rows ?? []) as BlockPage[], own = pages.filter((p) => p.type === 'identity_denied');
  const current = own.find((p) => app.custom_pages?.includes(p.uid))?.uid, [mode, setMode] = useState<Refused | null>(null), at = mode ?? (app.custom_deny_url ? 'address' : current ? 'page' : 'cloudflare');
  const [message, setMessage] = useState<string>(app.custom_deny_message ?? ''), [url, setUrl] = useState<string>(app.custom_deny_url ?? ''), [other, setOther] = useState<string>(app.custom_non_identity_deny_url ?? ''), [chosen, setChosen] = useState<string>(), picked = chosen ?? current ?? '';
  const change = (): Row | null => {
    const old = { custom_deny_message: app.custom_deny_message || null, custom_deny_url: app.custom_deny_url || null, custom_non_identity_deny_url: app.custom_non_identity_deny_url || null, custom_pages: app.custom_pages ?? [] };
    const drop = current ? own.find((p) => p.uid === current)! : undefined, taken = drop ? assign(app.custom_pages, drop, pages, false) : (app.custom_pages ?? []), use = own.find((p) => p.uid === picked);
    const next = { custom_deny_message: has(app, 'custom_deny_message') && at === 'cloudflare' ? message.trim() || null : null, custom_deny_url: at === 'address' ? url.trim() : null, custom_non_identity_deny_url: at === 'address' ? other.trim() || null : old.custom_non_identity_deny_url, custom_pages: at === 'page' && use ? assign(taken, use, pages, true) : taken };
    const changed = Object.fromEntries(Object.entries(next).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(old[k as keyof typeof old])));
    return Object.keys(changed).length ? changed : null;
  };
  return (
    <EditApp app={app} title="When somebody is refused" onClose={onClose} change={change} problem={() => (at === 'page' && !picked ? 'Choose a page.' : at === 'address' ? httpsProblem(url.trim()) ?? (other.trim() ? httpsProblem(other.trim()) : null) : null)}>
      <Field label="They see"><select value={at} onChange={(e) => setMode(e.target.value as Refused)}><option value="cloudflare">The page of Cloudflare</option><option value="page">A page of your own</option>{has(app, 'custom_deny_url') && <option value="address">Another address</option>}</select></Field>
      {at === 'cloudflare' && has(app, 'custom_deny_message') && <Field label="Text on it (optional)" hint="Such as whom to ask for access."><input value={message} placeholder="Ask in the platform channel for access." onChange={(e) => setMessage(e.target.value)} /></Field>}
      {at === 'page' && <Async query={query} rows={1} bare needs={PAGES}>{() => own.length ? <Field label="Page"><select value={picked} onChange={(e) => setChosen(e.target.value)}><option value="">Choose one</option>{own.map((p) => <option key={p.uid} value={p.uid}>{p.name}</option>)}</select></Field> : <Empty title="There is no page of your own yet">Add one under Block pages, for people who are blocked after the sign-in.</Empty>}</Async>}
      {at === 'address' && <><Field label="Refused after signing in"><input value={url} placeholder="https://example.com/no-access" spellCheck={false} onChange={(e) => setUrl(e.target.value)} /></Field><Field label="Refused without a sign-in (optional)" hint="For example because of the country or the device."><input value={other} placeholder="https://example.com/not-here" spellCheck={false} onChange={(e) => setOther(e.target.value)} /></Field></>}
    </EditApp>
  );
}

/* ---------- Connection ---------- */

/** What the other side has to know: a service that people sign in to, or the servers. */
export function AppConnection({ app }: AppTabProps) {
  return app.type === 'saas' ? <SaasConnection app={app} /> : <Authority app={app} />;
}

function SaasConnection({ app }: { app: App }) {
  const { data } = useOrganization(), [open, setOpen] = useState(false), s = app.saas_app ?? {}, oidc = s.auth_type === 'oidc', values = saasValues(app, data?.auth_domain);
  return (
    <>
      <Card title="Enter these at the other service" pad>
        {values.length ? <dl className="ac-values">{values.map(([label, value]) => <CopyLine key={label} label={label} value={value} />)}</dl> : <p className="muted">Cloudflare did not say any values for this application.</p>}
        {oidc && <p className="small muted ac-gap">The client secret was shown once, when the application was made. If it is lost, make a new application.</p>}
      </Card>
      <Card title="What the other service said">
        {oidc ? <Line title="Redirect addresses" control={<Change what="redirect addresses" app={app} onClick={() => setOpen(true)} />}>{(s.redirect_uris ?? []).map((u: string) => <span key={u} className="mono ac-block">{u}</span>)}</Line> : (
          <>
            <Line title="Entity ID" control={<Change what="entity ID and address" app={app} onClick={() => setOpen(true)} />}><span className="mono">{s.sp_entity_id || 'Not known'}</span></Line>
            <Line title="Address for answers"><span className="mono">{s.consumer_service_url || 'Not known'}</span></Line>
            <Line title="People are named by">{s.name_id_format === 'id' ? 'An ID of Cloudflare' : 'Their email address'}</Line>
          </>
        )}
      </Card>
      {open && <SaasDialog app={app} onClose={() => setOpen(false)} />}
    </>
  );
}
function SaasDialog({ app, onClose }: { app: App; onClose: () => void }) {
  const s = app.saas_app ?? {}, oidc = s.auth_type === 'oidc', [entity, setEntity] = useState<string>(s.sp_entity_id ?? ''), [consumer, setConsumer] = useState<string>(s.consumer_service_url ?? ''), [format, setFormat] = useState<string>(s.name_id_format ?? 'email'), [redirects, setRedirects] = useState<string>((s.redirect_uris ?? []).join('\n'));
  const next: Row = oidc ? { redirect_uris: [...new Set(redirects.split(/\s+/).filter(Boolean))] } : { sp_entity_id: entity.trim(), consumer_service_url: consumer.trim(), name_id_format: format };
  const same = Object.entries(next).every(([k, v]) => JSON.stringify(v) === JSON.stringify(s[k] ?? (k === 'name_id_format' ? 'email' : undefined)));
  return (
    <EditApp app={app} title="What the other service said" change={() => (same ? null : { saas_app: { ...s, ...next } })} onClose={onClose}
      problem={() => (oidc ? (!next.redirect_uris.length || next.redirect_uris.some((u: string) => !/^https?:\/\/\S+$/.test(u)) ? 'Enter at least one complete redirect address.' : null) : !next.sp_entity_id ? 'Enter the entity ID.' : httpsProblem(next.consumer_service_url))}
      sure={() => ask({ title: 'Save these values?', body: 'If one of them is wrong, nobody can sign in to this service through Cloudflare.', action: 'Save', safe: true })}>
      {oidc ? <Field label="Redirect addresses" hint="One per line, exactly as the other service shows them."><textarea rows={4} value={redirects} spellCheck={false} onChange={(e) => setRedirects(e.target.value)} /></Field> : (
        <>
          <Field label="Entity ID"><input value={entity} spellCheck={false} onChange={(e) => setEntity(e.target.value)} /></Field>
          <Field label="Address for answers" hint="Also called ACS or consumer service URL."><input value={consumer} spellCheck={false} onChange={(e) => setConsumer(e.target.value)} /></Field>
          <Field label="People are named by"><select value={format} onChange={(e) => setFormat(e.target.value)}><option value="email">Their email address</option><option value="id">An ID of Cloudflare</option></select></Field>
        </>
      )}
    </EditApp>
  );
}

const SSH_NEED = 'Access: SSH Auditing';
/** The key with which servers recognise people whom Access let in, so that nobody needs an SSH key of their own. */
function Authority({ app }: { app: App }) {
  const account = useAccount(), servers = app.type === 'infrastructure', path = `/accounts/${account.id}/access/${servers ? 'gateway_ca' : `apps/${enc(app.id)}/ca`}`, key = ['access-authority', account.id, servers ? 'gateway' : app.id], needs = servers ? SSH_NEED : APPS_NEED;
  const query = useApi(key, async () => { try { return await get<{ id?: string; public_key?: string } | null>(path); } catch (e) { if (e instanceof CfError && e.status === 404) return null; throw e; } });
  const make = useAction(() => call({ method: 'POST', path }), { success: 'Key created', refresh: [key], needs });
  return (
    <Card title="Let the server trust Access" pad>
      <Async query={query} rows={3} bare needs={needs}>
        {(ca) => !ca?.public_key ? (
          <Empty title="No key yet" action={<Button kind="primary" busy={make.isPending} onClick={() => make.mutate()}>Create the key</Button>}>{servers ? 'Servers need the public key of your account to recognise the people whom Access lets in. There is one for all of your servers.' : 'With this key, people need no SSH key of their own: the server trusts the short certificates that Access gives them. Without it, they sign in on the server as before.'}</Empty>
        ) : (
          <div className="stack">
            <p>Do this once on every server. {servers ? 'The key is the same for all of your servers.' : 'People then sign in on the server with the first part of their email address as user name.'}</p>
            <dl className="ac-values">
              <CopyLine label="1. Save this as /etc/ssh/ca.pub" value={ca.public_key} />
              <CopyLine label="2. Add these lines to /etc/ssh/sshd_config" value={'PubkeyAuthentication yes\nTrustedUserCAKeys /etc/ssh/ca.pub'} />
              <CopyLine label="3. Load the new configuration" value="sudo systemctl reload ssh" />
            </dl>
            <p className="small muted">The key is public. Keep your present connection open until a new one works, so that you do not lock yourself out.</p>
          </div>
        )}
      </Async>
    </Card>
  );
}

/* ---------- Settings ---------- */

export function AppSettings({ app }: AppTabProps) {
  const account = useAccount(), { key: list } = useResource(LISTS.apps), path = `/accounts/${account.id}/access/apps/${enc(app.id)}`, [open, setOpen] = useState<'address' | 'cors' | 'cookie' | 'servers' | null>(null), close = () => setOpen(null);
  const cors = corsMode(app), site = SAME_SITE.find(([id]) => id === String(app.same_site_cookie_attribute ?? '').toLowerCase()), name = app.name || app.domain || 'this application';
  const end = useAction(() => call({ method: 'POST', path: `${path}/revoke_tokens` }), { success: 'All sessions ended', needs: APPS_NEED });
  const remove = useAction(() => call({ method: 'DELETE', path }), { success: 'Application deleted', refresh: [list], needs: APPS_NEED, onDone: () => leave(['access', 'apps', app.id], 'access', 'apps') });
  return (
    <>
      {has(app, 'destinations') && <Addresses app={app} />}
      {app.type === 'bookmark' && <Card><Line title="Address" control={<Change what="address" app={app} onClick={() => setOpen('address')} />}><span className="mono">{app.domain}</span></Line></Card>}
      {has(app, 'target_criteria') && <Servers app={app} onEdit={() => setOpen('servers')} />}
      {has(app, 'cors_headers') && (
        <Card title="Programs and other websites">
          <AppSwitch app={app} name="service_auth_401_redirect" title="Answer programs with 401" on="A program without a valid service token gets the error 401 and no sign-in page." off="A program without a valid service token gets the sign-in page, which it cannot read." />
          <AppSwitch app={app} name="skip_interstitial" title="Sign in from the command line without asking" on="cloudflared opens the login in the browser at once." off="cloudflared shows a page where people confirm the sign-in." />
          <Line title="Calls from other websites (CORS)" control={<Change what="calls from other websites" app={app} onClick={() => setOpen('cors')} />}>{{ block: 'Access refuses the question that browsers send before such a call.', pass: 'Browsers may ask your server directly, without a sign-in.', answer: `Access answers browsers: ${app.cors_headers?.allow_all_origins ? 'every website may call it.' : `${words(app.cors_headers?.allowed_origins ?? []) || 'nobody'} may call it.`}` }[cors]}</Line>
          <AppSwitch app={app} name="allow_iframe" title="Show inside other websites" on="Other websites can show the application in a frame." off="Browsers do not show the application in a frame of another website." />
        </Card>
      )}
      {has(app, 'http_only_cookie_attribute') && (
        <Card title="Cookies">
          <AppSwitch app={app} name="http_only_cookie_attribute" title="Hide the cookie from scripts" normally on="Scripts in the page cannot read the sign-in, which protects it if a page is attacked." off="Scripts in the page can read the sign-in. Only useful if your application needs that." warn={(on) => (on ? undefined : 'Then every script in the page can read the sign-in and send it elsewhere.')} />
          <AppSwitch app={app} name="enable_binding_cookie" title="Tie the sign-in to the browser" on="A stolen cookie is worthless without a second one." off="Somebody who steals the cookie can use it until the session ends." warn={(on) => (on ? 'Do not turn this on for applications that are used with SSH, Remote Desktop or other programs, together with Zaraz or a Google tag gateway, or if people sign in with the Cloudflare client. They could no longer get in.' : undefined)} />
          <AppSwitch app={app} name="path_cookie_attribute" title="Separate sign-in for each path" on="The sign-in only counts for the path of this application." off="The sign-in counts for the whole hostname." />
          <AppSwitch app={app} name="eager_redirect_cookie_setting" title="Sign in to all addresses at once" normally on="After the sign-in, the browser goes through all addresses of the application, so that they work together at once." off="Each address signs people in when they first open it." />
          {has(app, 'same_site_cookie_attribute') && <Line title="Send the cookie along (SameSite)" control={<Change what="SameSite" app={app} onClick={() => setOpen('cookie')} />}>{site?.[1] ?? app.same_site_cookie_attribute}</Line>}
        </Card>
      )}
      <Card>
        {app.type !== 'bookmark' && <Line title="End all sessions" control={<Button busy={end.isPending} onClick={async () => { if (await ask({ title: `End all sessions of ${name}?`, body: 'Everybody who is in has to get in again. Who is signed in to Access and may still open it comes back without noticing. Everybody else is out. Unsaved work in the application can be lost.', action: 'End sessions' })) end.mutate(); }}><LogOut size={14} /> End sessions</Button>}>Useful after you changed the policies: sessions that are open go on until their time is over.</Line>}
        {!isBuiltIn(app) && <Line title="Delete this application" control={<Button kind="danger" busy={remove.isPending} onClick={async () => { if (await ask({ title: `Delete ${name}?`, body: `${deletedApp(app)} ${app.policies?.some((p) => p.reusable === false) ? 'Its own policies are deleted too.' : 'Policies that it shares with others stay.'}`, action: 'Delete application', typeToConfirm: name.length <= 40 ? name : 'delete' })) remove.mutate(); }}><Trash2 size={14} /> Delete</Button>}>{deletedApp(app)}</Line>}
      </Card>
      <Card title="For your own server" pad>
        <dl className="ac-values">{app.aud && <CopyLine label="Audience tag" value={app.aud} />}<CopyLine label="ID" value={app.id} /></dl>
        <p className="small muted ac-gap">Access adds a signed pass to every request. Your server can check that it was made for this audience tag, so that nobody gets around Access. <button type="button" className="link go" onClick={() => bridge.openExternal('https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/')}>How to check it</button> {app.created_at && <span title={dateTime(app.created_at)}>Made {ago(app.created_at)}{app.updated_at && `, changed ${ago(app.updated_at)}`}.</span>}</p>
      </Card>
      {open === 'address' && <TextDialog app={app} name="domain" title="Change address" label="Address" needed check={(t) => (/^https?:\/\//.test(t) ? httpsProblem(t) : addressProblem(t))} onClose={close} />}
      {open === 'servers' && <ServersDialog app={app} onClose={close} />}
      {open === 'cors' && <CorsDialog app={app} onClose={close} />}
      {open === 'cookie' && <SiteDialog app={app} onClose={close} />}
    </>
  );
}

function Addresses({ app }: { app: App }) {
  const places = placesOf(app), [open, setOpen] = useState<number | 'new' | null>(null), save = useSaveApp(app.id, 'Address taken out'), closed = isClosed(app);
  // Cloudflare knows a Worker by its tag.
  const account = useAccount(), scripts = useApi(['workers', account.id], () => get<WorkerScript[]>(`/accounts/${account.id}/workers/scripts`), { enabled: places.some((p) => p.worker_id) }).data, workers = scripts && Object.fromEntries(scripts.map((w) => [w.tag ?? w.id, w.id]));
  const remove = async (i: number) => {
    const { title } = placeWords(places[i], workers);
    if (await ask({ title: `Take ${title} out?`, body: 'Access no longer protects this address. If nothing else does, everybody who can reach it can open it at once.', action: 'Take out' })) save.mutate({ change: withPlaces(app, places.filter((_, n) => n !== i)), seen: app });
  };
  return (
    <Card title="Addresses" actions={!closed && app.type !== 'rdp' && <Button onClick={() => setOpen('new')}><Plus size={14} /> Add address</Button>}>
      {places.length ? places.map((p, i) => {
        const { title, about } = placeWords(p, workers);
        return <Line key={`${title}-${i}`} title={title} control={!closed && <span className="row">{canEditPlace(p) && <IconButton label={`Change ${title}`} onClick={() => setOpen(i)}><Pencil size={15} /></IconButton>}{places.length > 1 && <IconButton danger label={`Take ${title} out`} disabled={save.isPending} onClick={() => remove(i)}><Trash2 size={15} /></IconButton>}</span>}>{about}{p.uri === app.domain && places.length > 1 && '. The app launcher opens this one'}{p.overrides?.length > 0 && <> ({p.overrides.map((o: Row) => o.path_pattern).filter(Boolean).join(', ')})</>}</Line>;
      }) : <Empty title="Cloudflare does not say what this application protects" />}
      {open !== null && <PlaceDialog app={app} at={open === 'new' ? undefined : open} onClose={() => setOpen(null)} />}
    </Card>
  );
}
function PlaceDialog({ app, at, onClose }: { app: App; at?: number; onClose: () => void }) {
  const [places] = useState(() => placesOf(app)), was = at === undefined ? undefined : places[at], start = was ? toDraft(was) : EMPTY_PLACE, [d, setD] = useState<Draft>(start), private_ = d.kind === 'private', web = app.type === 'self_hosted';
  const same = JSON.stringify(d) === JSON.stringify(start), next = () => { const place = toPlace(d, was); return withPlaces(app, was ? places.map((p, i) => (i === at ? place : p)) : [...places, place]); };
  return (
    <EditApp app={app} title={was ? 'Change address' : 'Add address'} action={was ? 'Save address' : 'Add address'} problem={() => placeProblem(d, app)} change={() => (same && was ? null : next())} onClose={onClose}
      sure={() => ask({ title: was ? 'Change this address?' : 'Protect this address too?', body: was ? `${placeWords(was).title} is no longer protected, so everybody who can reach it can open it. The new address asks for a sign-in at once.` : 'It asks for a sign-in at once, with the same policies. Programs that call it without a service token stop working.', action: was ? 'Change address' : 'Add address', safe: !was })}>
      {!was && web && <Field label="Where it is"><select value={d.kind} onChange={(e) => setD({ ...EMPTY_PLACE, kind: e.target.value as Draft['kind'] })}><option value="public">On a domain of this account</option><option value="private">In your private network</option></select></Field>}
      <Field label="Address" hint={private_ ? 'An IP address, a range such as 10.0.4.0/24, or a private hostname. People reach it with the Cloudflare client.' : web ? 'May have a path. * stands for any text.' : 'A whole hostname, without a path.'}><input value={d.address} placeholder={private_ ? '10.0.4.12' : 'wiki.example.com'} spellCheck={false} onChange={(e) => setD({ ...d, address: e.target.value })} /></Field>
      {private_ && <div className="rule-fields"><Field label="Port (optional)" hint="One port or a range. Empty means all."><input value={d.port} placeholder="443" onChange={(e) => setD({ ...d, port: e.target.value })} /></Field><Field label="Only"><select value={d.protocol} onChange={(e) => setD({ ...d, protocol: e.target.value })}><option value="">TCP and UDP</option><option value="tcp">TCP</option><option value="udp">UDP</option></select></Field></div>}
    </EditApp>
  );
}

function Servers({ app, onEdit }: { app: App; onEdit: () => void }) {
  const list = targetsOf(app), simple = list.length === 1 && !list[0].tags.length && !app.target_criteria[0].require && !app.target_criteria[0].exclude;
  return (
    <Card title="Servers" actions={simple && <Change what="servers" app={app} onClick={onEdit} />}>
      {list.map((c, i) => <Line key={i} title={`${c.protocol ?? 'SSH'} on port ${c.port ?? '?'}`}>{words([...c.names, ...c.tags.map((t) => `all with the tag ${t}`)]) || 'No server is named.'}</Line>)}
      {!simple && <p className="ac-pad small muted">This is more detailed than the form here can show. Change it in Cloudflare. Everything stays as it is when you change something else.</p>}
    </Card>
  );
}
function ServersDialog({ app, onClose }: { app: App; onClose: () => void }) {
  const [criterion] = app.target_criteria as Row[], start = targetsOf(app)[0], [names, setNames] = useState(start.names), [port, setPort] = useState(String(start.port ?? ''));
  const part = criterion.include ? { include: { ...criterion.include, target_attributes: { ...criterion.include.target_attributes, hostname: names } } } : { target_attributes: { ...criterion.target_attributes, hostname: names } };
  return (
    <EditApp app={app} title="Servers" problem={() => (!names.length ? 'Choose at least one server.' : !port.trim() || port.includes('-') ? 'Enter one port, such as 22.' : portProblem(port))} change={() => (JSON.stringify([names, port]) === JSON.stringify([start.names, String(start.port ?? '')]) ? null : { target_criteria: [{ ...criterion, ...part, port: Number(port) }] })} onClose={onClose}
      sure={() => ask({ title: 'Change the servers?', body: 'People whom the policies let in reach exactly these servers, at once.', action: 'Save', safe: true })}>
      <TargetPicker chosen={names} onChange={setNames} />
      <Field label="Port"><input inputMode="numeric" value={port} onChange={(e) => setPort(e.target.value)} /></Field>
    </EditApp>
  );
}
/** Servers are listed under Private networks. Applications find them by their name. */
export function TargetPicker({ chosen, onChange }: { chosen: string[]; onChange: (names: string[]) => void }) {
  const query = useResource(SECTIONS.networks.find((d) => d.id === 'servers')!).query, all = [...new Set([...chosen, ...(query.data?.rows ?? []).map((r) => String(r.hostname))])];
  return (
    <div className="field" role="group" aria-label="Servers"><span>Servers</span>
      <Async query={query} rows={2} bare needs="Zero Trust">{() => all.length ? <div className="checks">{all.map((n) => <label key={n}><input type="checkbox" checked={chosen.includes(n)} onChange={() => onChange(chosen.includes(n) ? chosen.filter((c) => c !== n) : [...chosen, n])} /> {n}</label>)}</div> : <span className="hint">There is no server yet. Add one first, under Private networks, Servers. <button type="button" className="link" onClick={() => go('networks', 'servers')}>Open the list</button></span>}</Async>
    </div>
  );
}

function CorsDialog({ app, onClose }: { app: App; onClose: () => void }) {
  const [start] = useState(() => ({ mode: corsMode(app), form: toCors(app.cors_headers ?? undefined) })), [mode, setMode] = useState<CorsMode>(start.mode), [c, setC] = useState(start.form), set = (next: Partial<typeof c>) => setC({ ...c, ...next });
  return (
    <EditApp app={app} wide={mode === 'answer'} title="Calls from other websites" problem={() => (mode === 'answer' ? corsProblem(c) : null)} change={() => (JSON.stringify([mode, c]) === JSON.stringify([start.mode, start.form]) ? null : { options_preflight_bypass: mode === 'pass' ? true : null, cors_headers: mode === 'answer' ? corsBody(c) : null })} onClose={onClose}
      sure={async () => mode !== 'pass' || ask({ title: 'Let these questions through?', body: 'Requests with the method OPTIONS then reach your server without a sign-in. The settings that Access uses for its own answers are deleted.', action: 'Save' })}>
      <p className="muted">Before a website calls another one, browsers ask with OPTIONS whether it may. This question never has a sign-in with it.</p>
      <Field label="When a browser asks"><select value={mode} onChange={(e) => setMode(e.target.value as CorsMode)}><option value="block">Refuse it</option><option value="answer">Access answers</option><option value="pass">Your server answers</option></select></Field>
      {mode === 'answer' && (
        <>
          <SwitchLine title="Every website may call it" checked={c.anyOrigin} onChange={(anyOrigin) => set({ anyOrigin })} />
          {!c.anyOrigin && <Field label="Websites that may call it" hint="One per line, with https:// and without a path."><textarea rows={2} value={c.origins} placeholder="https://app.example.com" spellCheck={false} onChange={(e) => set({ origins: e.target.value })} /></Field>}
          <SwitchLine title="With cookies" about="Needed if the call belongs to somebody who is signed in." checked={c.credentials} onChange={(credentials) => set({ credentials })} />
          <SwitchLine title="All methods" checked={c.anyMethod} onChange={(anyMethod) => set({ anyMethod })} />
          {!c.anyMethod && <div className="field" role="group" aria-label="Methods"><span>Methods</span><div className="ac-methods">{METHODS.map((m) => <label key={m} className="check"><input type="checkbox" checked={c.methods.includes(m)} onChange={() => set({ methods: c.methods.includes(m) ? c.methods.filter((x) => x !== m) : [...c.methods, m] })} /> {m}</label>)}</div></div>}
          <SwitchLine title="All headers" checked={c.anyHeader} onChange={(anyHeader) => set({ anyHeader })} />
          {!c.anyHeader && <Field label="Headers (optional)" hint="One per line"><textarea rows={2} value={c.headers} placeholder="Content-Type" spellCheck={false} onChange={(e) => set({ headers: e.target.value })} /></Field>}
          <Field label="Browsers may remember the answer, in seconds (optional)"><input inputMode="numeric" value={c.age} onChange={(e) => set({ age: e.target.value })} /></Field>
        </>
      )}
    </EditApp>
  );
}
function SiteDialog({ app, onClose }: { app: App; onClose: () => void }) {
  const start = String(app.same_site_cookie_attribute ?? '').toLowerCase(), [value, setValue] = useState(start);
  return <EditApp app={app} title="Send the cookie along" change={() => (value === start ? null : { same_site_cookie_attribute: value || null })} onClose={onClose}><Field label="When" hint={value === 'strict' ? 'Strict can end in “too many redirects” right after the sign-in. Try it before others need the application.' : 'If you are not sure, leave it to the browser.'}><select value={value} onChange={(e) => setValue(e.target.value)}>{SAME_SITE.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></Field></EditApp>;
}
