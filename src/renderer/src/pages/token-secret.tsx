import { Check, Copy } from 'lucide-react';
import { useRef, useState } from 'react';
import { bridge, copy } from '../lib/api';
import { useLeaveGuard } from '../lib/leave';
import { ask, Button, Dialog, FormError } from '../ui/kit';
import { Warning } from './token-data';

/** A new secret, as long as its window is open. It is held by the page alone: not in the store of answers, in no address and in no file. */
export interface Secret {
  name: string;
  value: string;
  /** What Cloudflare saved in another way than it was asked to. */
  odd?: string[];
  /** This app used the old secret, which does not work any more. */
  app?: boolean;
}

/** Asks before the page is left while Cloudflare makes a secret, because its answer is the only one that has it. */
export function useSecretOnItsWay(waiting: boolean) {
  const question = { title: 'Leave before you see the new secret?', body: 'Cloudflare is sending it now, and only once. If you leave, nobody can see it, and you have to make another one.', action: 'Leave' };
  useLeaveGuard(() => waiting, question, { ...question, title: 'Close before you see the new secret?', action: 'Close' });
}

/** Shows a secret once. Until it was copied, only a clear answer closes the window. */
export function SecretDialog({ secret: { name, value, odd = [], app }, onClose }: { secret: Secret; onClose: () => void }) {
  const [copied, setCopied] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState(''), asking = useRef(false);
  const question = { title: 'Close without copying the secret?', body: 'Nobody can see it again. You would have to make a new one.', action: 'Close' };
  // Once Slopflare itself has the new secret, the page may go.
  useLeaveGuard(() => !copied && !busy, { ...question, title: 'Leave without copying the secret?', action: 'Leave' }, question);
  const close = async () => {
    if (busy || asking.current) return;
    asking.current = true;
    const yes = copied || (await ask(question));
    asking.current = false;
    if (yes) onClose();
  };
  const take = async () => { await copy(value, 'Secret copied', true); setCopied(true); };
  /** The login keeps its name. If this works, the page is loaded again. */
  const connect = async () => {
    setBusy(true);
    setError('');
    try {
      const { login } = await bridge.auth.status(), res = await bridge.auth.connect(value, { renew: login });
      if (res.ok) return;
      setError(res.error ?? 'Slopflare could not connect with it. Try again.');
    } catch {
      // The reason could repeat what was sent, so it is not shown.
      setError('Slopflare could not connect with it. Copy the secret, then choose your login at the top and paste it there.');
    }
    setBusy(false);
  };
  return (
    <Dialog stay title={`The secret of ${name}`} onClose={close} footer={<><Button disabled={busy} kind={copied && !app ? 'primary' : undefined} onClick={close}>I have saved it</Button>{app && <Button kind="primary" busy={busy} onClick={connect}>Use it in Slopflare</Button>}</>}>
      <p>Copy it now and keep it in a safe place, such as a password manager. Cloudflare shows it only once, and Slopflare does not keep it.</p>
      <div className="inset tk-secret">
        <span className="mono break">{value}</span>
        <Button kind={copied || app ? undefined : 'primary'} onClick={take}>{copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'Copy again' : 'Copy secret'}</Button>
      </div>
      {odd.length > 0 && <Warning bad>Cloudflare did not confirm {odd.join(' and ')} as you chose. Look at the token before you use it, and delete it if something is wrong.</Warning>}
      {app && <Warning>Slopflare used the old secret, which does not work any more. Choose “Use it in Slopflare” to go on with the new one. If something else uses this token too, copy the secret first.</Warning>}
      <p className="muted small">Whoever has this secret can do everything that the token may do. Do not put it into code or send it by mail.</p>
      <FormError error={error} />
    </Dialog>
  );
}
