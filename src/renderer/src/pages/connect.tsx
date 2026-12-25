import { ExternalLink } from 'lucide-react';
import { useState } from 'react';
import type { AuthStatus } from '../../../shared/types';
import { bridge } from '../lib/api';
import { byHand, tokenUrl, type Access } from '../lib/token';
import { HeroArt } from '../ui/hero';
import { Button, Dialog, Segmented } from '../ui/kit';
import { Logo } from '../ui/logo';
import './entry.css';

/** `notice` is what went wrong before this page was opened. */
export function Connect({ onConnected, notice }: { onConnected: (status: AuthStatus) => void; notice?: string }) {
  const [access, setAccess] = useState<Access>('edit');
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ text: string; detail?: string } | null>(null);
  const [more, setMore] = useState(false);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await bridge.auth.connect(token);
      if (res.ok) onConnected(res.status);
      else setError({ text: res.error ?? 'Could not connect. Try again.', detail: res.detail });
    } catch (e) {
      setError({ text: 'Could not connect. Try again, or start Slopflare again.', detail: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="connect">
      <div className="hero connect-art" data-tone="moss"><HeroArt tone="moss" cover /></div>
      <div className="connect-bar"><Logo size={18} /> <b>Slopflare</b></div>
      <div className="connect-body">
        <header className="connect-lead">
          <h1>Connect your <b>Cloudflare account</b></h1>
          <p>Slopflare uses an API token that you create, so you decide what it can see and change.</p>
          <p className="small">Slopflare is an unofficial app. It is not made or endorsed by Cloudflare.</p>
        </header>
        <main className="connect-card">
          {notice && <div role="alert" className="note-box break" style={{ margin: '24px 24px 0' }}>{notice}</div>}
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
                <input id="token" type="password" className="mono" value={token} autoComplete="off" spellCheck={false} aria-describedby="token-note" aria-invalid={!!error} onChange={(e) => setToken(e.target.value)} />
                {error && <div role="alert" className="connect-error">{error.text}{error.detail && <p className="muted small">{error.detail}</p>}</div>}
                <div className="connect-send">
                  <p id="token-note" className="muted small">Stored encrypted for your Windows user, and sent only to api.cloudflare.com.</p>
                  <Button type="submit" kind="primary" busy={busy} disabled={!token.trim()}>Connect</Button>
                </div>
              </form>
            </li>
          </ol>
        </main>
      </div>
      {more && <MorePermissions access={access} onClose={() => setMore(false)} />}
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
        {(['Account', 'Zone'] as const).map((scope) => (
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
