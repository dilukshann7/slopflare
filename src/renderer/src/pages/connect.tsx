import { ChevronLeft, ExternalLink, Info } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { AuthStatus, Login } from '../../../shared/types';
import { bridge } from '../lib/api';
import { LONGEST_NAME, nameOf, nameProblem } from '../lib/logins';
import { byHand, tokenUrl, type Access } from '../lib/token';
import { HeroArt } from '../ui/hero';
import { ask, Button, Dialog, Field, Segmented } from '../ui/kit';
import { LoginList, useLogins, useMayEnd } from '../ui/logins';
import { Logo } from '../ui/logo';
import { SettingsButton } from '../ui/settings';
import { toast } from '../ui/toast';
import './entry.css';

interface Props {
  auth: AuthStatus;
  onChange: (status: AuthStatus) => void;
  /** Gets a new token in place of its old one. */
  login?: Login;
  /** The way back to the login in use, if there is one. */
  onBack?: () => void;
}

/** Connects a login. Afterwards the main process loads the page again, for the login that is in use then. */
export function Connect({ auth, onChange, login, onBack }: Props) {
  const [access, setAccess] = useState<Access>('edit');
  const [renewing, setRenewing] = useState(login);
  const [token, setToken] = useState('');
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; detail?: string; field?: 'name' } | null>(null);
  const [more, setMore] = useState(false);
  const mayEnd = useMayEnd();
  const inUse = auth.logins.find((l) => l.id === auth.login);
  const choices = !renewing && !auth.connected && auth.logins.length > 0;
  const back = renewing && !login ? () => setRenewing(undefined) : onBack;
  const { actions, windows } = useLogins(auth, onChange, (l) => {
    setError(null);
    setRenewing(l);
  });

  useEffect(() => {
    if (!auth.connected && auth.logins.length) void bridge.auth.check().then(onChange, () => {});
  }, []);
  const field = useRef<HTMLInputElement>(null);
  // Whoever asked for this page may have a token in the clipboard already.
  useEffect(() => { if (renewing || onBack) field.current?.focus(); }, [renewing]);

  const submit = async () => {
    const wanted = renewing ? '' : name.trim();
    const problem = wanted && nameProblem(wanted, auth.logins);
    if (problem) return setError({ text: problem, field: 'name' });
    if (auth.unreadable && !(await ask({
      title: 'Replace the saved logins?',
      body: 'Slopflare cannot read the file with your saved logins. This login takes its place, so you would have to connect the others again with new tokens.',
      action: 'Replace saved logins',
    }))) return;
    if (auth.connected && !(await mayEnd('Connect with this token?', 'Connect'))) return;
    setBusy(true);
    setError(null);
    try {
      const res = await bridge.auth.connect(token, { name: wanted || undefined, renew: renewing?.id, replace: !!auth.unreadable });
      if (res.ok) return;
      if (!res.cancelled) setError({ text: res.error ?? 'Could not connect. Try again.', detail: res.detail });
    } catch (e) {
      setError({ text: 'Could not connect. Try again, or start Slopflare again.', detail: (e as Error).message });
    }
    setBusy(false);
  };
  const readAgain = async () => {
    if (!(await bridge.auth.reload())) toast.error('The saved logins still cannot be read.');
  };

  return (
    <div className="connect">
      <div className="hero connect-art" data-tone="moss"><HeroArt tone="moss" cover /></div>
      <div className="connect-bar"><Logo size={18} /> <b>Slopflare</b> <span className="grow" /><SettingsButton /></div>
      <div className="connect-body">
        <header className="connect-lead">
          {back && <button type="button" className="connect-back" onClick={back}><ChevronLeft size={16} /> <span className="truncate">Back{onBack === back && inUse && ` to ${nameOf(inUse)}`}</span></button>}
          <h1 className="break">{renewing ? <>A new token for <b>{nameOf(renewing)}</b></> : auth.connected ? <>Add another <b>login</b></> : <>Connect your <b>Cloudflare account</b></>}</h1>
          <p>{renewing ? 'The login keeps its name, and its old token is removed from this computer.' : auth.connected ? 'The login that you use now stays saved, so you can switch between them. A second token that can only view is good for looking around.' : 'Slopflare uses an API token that you create, so you decide what it can see and change.'}</p>
          <p className="small">Slopflare is an unofficial app. It is not made or endorsed by Cloudflare.</p>
        </header>
        <main className="connect-card">
          {!auth.connected && auth.warning && <div role="alert" className="note-box break" style={{ margin: '24px 24px 0' }}>{auth.warning}</div>}
          {auth.unreadable && (
            <div role="alert" className="note-box connect-unreadable">
              <Info size={16} />
              <div className="grow break"><b>Your saved logins cannot be read.</b> The file is damaged, in use by another program, or from another Windows user. Slopflare has not changed it: <span className="mono">{auth.unreadable}</span></div>
              <Button onClick={readAgain}>Try again</Button>
            </div>
          )}
          {choices && <section className="connect-saved"><h2>Saved logins</h2><LoginList auth={auth} actions={actions} /></section>}
          <ol>
            <li>
              <i aria-hidden="true">1</i>
              <div className="stack tight">
                <div>
                  <h2>Create a token in Cloudflare</h2>
                  <p className="muted">The permissions are filled in for you. Review them, then choose Continue to summary.</p>
                </div>
                <div className="row wrap">
                  <Segmented label="Access" value={access} onChange={setAccess} options={[['edit', 'View and edit'], ['read', 'View only']]} />
                  <Button kind={token.trim() ? undefined : 'primary'} onClick={() => bridge.openExternal(tokenUrl(access))}>
                    Open Cloudflare <ExternalLink size={13} />
                  </Button>
                </div>
                <p className="muted small">Some products need permissions that Cloudflare cannot fill in. <button className="link go" onClick={() => setMore(true)}>More permissions</button></p>
              </div>
            </li>
            <li>
              <i aria-hidden="true">2</i>
              <form
                className="stack tight"
                onSubmit={(e) => {
                  e.preventDefault();
                  void submit();
                }}
              >
                <h2><label htmlFor="token">Paste the token here</label></h2>
                <input ref={field} id="token" type="password" className="mono" value={token} autoComplete="off" spellCheck={false} aria-describedby="token-note" aria-invalid={!!error && !error.field} onChange={(e) => setToken(e.target.value)} />
                {!renewing && auth.logins.length > 0 && <Field label="Name (optional)" hint="Without one, the login is named after its account."><input value={name} maxLength={LONGEST_NAME} spellCheck={false} placeholder="Work, view only" aria-invalid={error?.field === 'name'} onChange={(e) => setName(e.target.value)} /></Field>}
                {error && <div role="alert" className="connect-error">{error.text}{error.detail && <p className="muted small">{error.detail}</p>}</div>}
                <div className="connect-send">
                  <p id="token-note" className="muted small">Stored encrypted for your Windows user, and sent only to api.cloudflare.com.</p>
                  <Button type="submit" kind="primary" busy={busy} disabled={!token.trim()}>{renewing ? 'Replace token' : 'Connect'}</Button>
                </div>
              </form>
            </li>
          </ol>
        </main>
      </div>
      {more && <MorePermissions access={access} onClose={() => setMore(false)} />}
      {windows}
    </div>
  );
}

/** What Cloudflare's link cannot fill in. */
function MorePermissions({ access, onClose }: { access: Access; onClose: () => void }) {
  const list = byHand(access);
  return (
    <Dialog title="More permissions" wide onClose={onClose}>
      <p className="muted">
        For these products, add the permission yourself: choose Add more in the token form. You can also edit a token later, and its value stays the same. A page that lacks a permission tells you its name.
      </p>
      <div className="perms">
        {(['Account', 'Zone', 'User'] as const).map((scope) => (
          <section key={scope}>
            <h3>{scope}</h3>
            <dl>
              {list.filter((p) => p.scope === scope).map((p) => (
                <div key={p.name}>
                  <dt>{p.name} <span>{p.access}</span></dt>
                  {p.uses.join().toLowerCase() !== p.name.toLowerCase() && <dd>{p.uses.join(', ')}</dd>}
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Dialog>
  );
}
