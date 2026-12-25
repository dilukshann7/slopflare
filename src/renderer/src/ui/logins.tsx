import { useQueryClient } from '@tanstack/react-query';
import { Check, LoaderCircle, Pencil, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { AuthResult, AuthStatus, Login } from '../../../shared/types';
import { bridge } from '../lib/api';
import { mayLeave } from '../lib/leave';
import { LONGEST_NAME, nameOf, nameProblem, removalText, tokenState } from '../lib/logins';
import { whenDisconnected } from '../lib/uploads';
import { ask, Button, Dialog, Field, FormError, IconButton } from './kit';
import { toast } from './toast';
import './logins.css';

/** Asks before the work with the login in use ends: first about unsaved text, then about what is still running. */
export function useMayEnd() {
  const client = useQueryClient();
  return async (title: string, action: string) => {
    if (!(await mayLeave())) return false;
    const ends = whenDisconnected(await bridge.auth.running(), client.isMutating() > 0);
    return !ends || ask({ title, body: ends, action });
  };
}

interface Actions {
  use: (login: Login) => void;
  rename: (login: Login) => void;
  remove: (login: Login) => void;
  renew: (login: Login) => void;
}

/** What can be done with saved logins. Whoever uses this has to draw `windows`. After a change of the login in use, the main process loads the page again. */
export function useLogins(auth: AuthStatus, onChange: (status: AuthStatus) => void, renew: (login: Login) => void): { actions: Actions; windows: ReactNode } {
  const client = useQueryClient();
  const mayEnd = useMayEnd();
  const [renaming, setRenaming] = useState<Login | null>(null);
  const [trying, setTrying] = useState<{ login: Login; failure?: AuthResult } | null>(null);
  const tries = useRef(0);
  // An answer that arrives when nobody waits for it any more must not change the login.
  useEffect(() => () => void bridge.auth.cancel(), []);

  const use = async (login: Login) => {
    if (auth.connected && !(await mayEnd(`Switch to ${nameOf(login)}?`, 'Switch'))) return;
    const mine = ++tries.current;
    setTrying({ login });
    const failure = await bridge.auth.use(login.id).catch((e: Error): AuthResult => ({ ok: false, error: e.message }));
    if (failure.ok || mine !== tries.current) return;
    setTrying(failure.cancelled ? null : { login, failure });
    // The list now says that the token does not work.
    if (failure.refused) onChange(await bridge.auth.status());
  };
  const stop = () => {
    tries.current++;
    setTrying(null);
    void bridge.auth.cancel();
  };

  const remove = async (login: Login) => {
    const inUse = login.id === auth.login;
    if (inUse && !(await mayLeave())) return;
    const ends = inUse ? whenDisconnected(await bridge.auth.running(), client.isMutating() > 0) : '';
    const yes = await ask({
      title: `Remove ${nameOf(login)}?`,
      body: `${removalText(login)} ${ends}`.trim(),
      action: 'Remove login',
    });
    if (!yes) return;
    const status = await bridge.auth.remove(login.id);
    if (inUse) return;
    onChange(status);
    if (status.warning) toast.error(status.warning);
    else toast.ok('Login removed');
  };

  return {
    actions: { use, remove, renew, rename: setRenaming },
    windows: (
      <>
        {renaming && <RenameDialog login={renaming} logins={auth.logins} onChange={onChange} onClose={() => setRenaming(null)} />}
        {trying && <TryDialog {...trying} inUse={auth.logins.find((l) => l.id === auth.login)} onClose={stop} onAgain={() => use(trying.login)} onRenew={() => { stop(); renew(trying.login); }} />}
      </>
    ),
  };
}

function TryDialog({ login, failure, inUse, onClose, onAgain, onRenew }: { login: Login; failure?: AuthResult; inUse?: Login; onClose: () => void; onAgain: () => void; onRenew: () => void }) {
  const name = nameOf(login);
  if (!failure) {
    return (
      <Dialog title={inUse ? `Switching to ${name}` : `Connecting with ${name}`} onClose={onClose} footer={<Button onClick={onClose}>Cancel</Button>}>
        <p className="row muted" role="status"><LoaderCircle size={16} className="spin" /> Asking Cloudflare whether the token still works.</p>
      </Dialog>
    );
  }
  return (
    <Dialog
      key="failed"
      title={failure.refused ? `${name} does not work any more` : `Could not use ${name}`}
      onClose={onClose}
      onSubmit={failure.refused ? onRenew : onAgain}
      footer={<><Button onClick={onClose}>Cancel</Button><Button type="submit" kind="primary">{failure.refused ? 'Paste a new token' : 'Try again'}</Button></>}
    >
      <div role="alert">
        <p className="break">{failure.error}</p>
        {failure.detail && <p className="muted small break">{failure.detail}</p>}
      </div>
      {inUse && <p className="muted break">Nothing has changed. You still use {nameOf(inUse)}.</p>}
    </Dialog>
  );
}

function RenameDialog({ login, logins, onChange, onClose }: { login: Login; logins: Login[]; onChange: (status: AuthStatus) => void; onClose: () => void }) {
  const [name, setName] = useState(login.name);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<{ text: string; attempt: number }>();
  const fail = (text: string) => setFailure((old) => ({ text, attempt: (old?.attempt ?? 0) + 1 }));
  const save = async () => {
    const problem = nameProblem(name, logins, login.id);
    if (problem) return fail(problem);
    setBusy(true);
    try {
      onChange(await bridge.auth.rename(login.id, name.trim()));
      toast.ok('Login renamed');
      onClose();
    } catch (e) {
      fail((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Dialog title={`Rename ${nameOf(login)}`} stay={busy} onClose={() => { if (!busy) onClose(); }} onSubmit={save} footer={<><Button disabled={busy} onClick={onClose}>Cancel</Button><Button type="submit" kind="primary" busy={busy}>Rename</Button></>}>
      <Field label="Name" hint="Only you see it. Cloudflare does not get it.">
        <input value={name} maxLength={LONGEST_NAME} spellCheck={false} placeholder="Work, view only" onChange={(e) => setName(e.target.value)} />
      </Field>
      <FormError error={failure?.text} attempt={failure?.attempt} />
    </Dialog>
  );
}

/** The saved logins, with a mark on the one in use. */
export function LoginList({ auth, actions }: { auth: AuthStatus; actions: Actions }) {
  return (
    <ul className="logins">
      {auth.logins.map((login) => {
        const name = nameOf(login), inUse = login.id === auth.login, state = tokenState(login);
        return (
          <li key={login.id} className="login">
            <button type="button" className="login-use" aria-current={inUse || undefined} onClick={() => actions.use(login)}>
              <span className="login-mark">{inUse && <Check size={16} aria-label="In use" />}</span>
              <span className="grow">
                <span className="login-name truncate">{name}</span>
                <span className="login-note">
                  {login.name && <span>Token ending <span className="mono">{login.hint}</span></span>}
                  {state && <span data-tone={state.tone}>{state.text}</span>}
                  {!login.persisted && <span data-tone="warn">Not saved, so it is forgotten when you close Slopflare</span>}
                </span>
              </span>
            </button>
            {state?.tone && <Button aria-label={`New token for ${name}`} onClick={() => actions.renew(login)}>New token</Button>}
            <IconButton label={`Rename ${name}`} onClick={() => actions.rename(login)}><Pencil size={14} /></IconButton>
            <IconButton danger label={`Remove ${name}`} onClick={() => actions.remove(login)}><Trash2 size={14} /></IconButton>
          </li>
        );
      })}
    </ul>
  );
}
