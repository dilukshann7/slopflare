import { Plus, UserRound } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { AuthStatus, Login } from '../../../shared/types';
import { bridge } from '../lib/api';
import { dropSecondClick } from '../lib/dialog';
import { nameOf, onLogins, tokenState } from '../lib/logins';
import { Button } from '../ui/kit';
import { LoginList, useLogins } from '../ui/logins';
import { Connect } from './connect';

/** Shows which login is in use, and changes, adds, renames and removes logins. */
export function LoginMenu({ auth, onChange }: { auth: AuthStatus; onChange: (status: AuthStatus) => void }) {
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  /** The connect page over the current one: for another login, or for a new token of this one. */
  const [connecting, setConnecting] = useState<'add' | Login | null>(null);
  const { actions, windows } = useLogins(auth, onChange, setConnecting);
  const inUse = auth.logins.find((l) => l.id === auth.login);

  const renew = useRef(() => {});
  renew.current = () => setConnecting(inUse ?? 'add');
  useEffect(() => onLogins((what) => {
    if (what === 'renew') return renew.current();
    // The search that asked for this closes first, and gives the focus back.
    setTimeout(() => {
      button.current?.focus();
      menu.current?.showPopover();
    });
  }), []);

  // The menu gives the focus back to its button, and the window that opens next gives it back there as well.
  const andClose = <A extends unknown[]>(action: (...args: A) => void) => (...args: A) => {
    menu.current?.hidePopover();
    action(...args);
  };
  const several = auth.logins.length > 1;
  const state = inUse && tokenState(inUse);
  const label = `Logins. ${inUse ? `You use ${nameOf(inUse)}.` : ''} ${state?.tone ? `${state.text}.` : ''}`.trim();

  return (
    <>
      <button ref={button} type="button" className={`login-btn ${several ? 'btn' : 'icon-btn'}`} popoverTarget="login-menu" aria-label={label} title={label}>
        <UserRound size={15} />
        {several && inUse && <span className="truncate">{nameOf(inUse)}</span>}
        {state?.tone && <i data-tone={state.tone} />}
      </button>
      {createPortal(
        <div
          ref={menu}
          id="login-menu"
          className="login-menu"
          popover="auto"
          role="group"
          aria-label="Logins"
          onToggle={(e) => { if (e.newState === 'open') void bridge.auth.check().then(onChange, () => {}); }}
        >
          <LoginList auth={auth} actions={{ use: andClose((login) => { if (login.id !== auth.login) actions.use(login); }), rename: andClose(actions.rename), remove: andClose(actions.remove), renew: andClose(actions.renew) }} />
          <div className="login-foot">
            <span className="muted small">Encrypted for your Windows user.</span>
            <Button onClick={andClose(() => setConnecting('add'))}><Plus size={14} /> Add login</Button>
          </div>
        </div>,
        document.body,
      )}
      {createPortal(windows, document.body)}
      {connecting && <ConnectOver auth={auth} onChange={onChange} login={connecting === 'add' ? undefined : connecting} onClose={() => setConnecting(null)} />}
    </>
  );
}

/** The connect page in front of the current one, which stays as it is until another login is connected. */
function ConnectOver({ auth, onChange, login, onClose }: { auth: AuthStatus; onChange: (status: AuthStatus) => void; login?: Login; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => {
      dropSecondClick();
      dialog.close();
    };
  }, []);
  return createPortal(
    <dialog
      ref={ref}
      className="connect-over"
      aria-label={login ? 'New token' : 'Add login'}
      onCancel={(e) => {
        if (e.target !== ref.current) return;
        e.preventDefault();
        onClose();
      }}
    >
      <Connect auth={auth} onChange={onChange} login={login} onBack={onClose} />
    </dialog>,
    document.body,
  );
}
