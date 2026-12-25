import { ArrowUpRight, Download, Info, RotateCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { UpdateState } from '../../../shared/types';
import { bridge } from '../lib/api';
import { Button, Dialog, FormError, IconButton, Switch } from './kit';
import { toast } from './toast';

const HOME = 'https://github.com/dilukshann7/slopflare';

function useUpdates() {
  const [state, setState] = useState<UpdateState>();
  useEffect(() => {
    const off = bridge.updates.onChange(setState);
    void bridge.updates.state().then(setState);
    return off;
  }, []);
  return state;
}

/** The version of the app, and a button that stands out once there is a newer one. */
export function About() {
  const state = useUpdates();
  const [open, setOpen] = useState(false);
  if (!state) return null;
  const { step, next } = state;
  return (
    <>
      {next
        ? <Button className="update-btn" onClick={() => setOpen(true)}>{step === 'ready' ? <RotateCw size={14} /> : <Download size={14} />} {step === 'downloading' ? `Downloading ${state.percent ?? 0}%` : step === 'ready' ? 'Restart to update' : `Update to ${next}`}</Button>
        : <IconButton label="About Slopflare" onClick={() => setOpen(true)}><Info size={15} /></IconButton>}
      {open && <AboutDialog state={state} onClose={() => setOpen(false)} />}
    </>
  );
}

export function AboutDialog({ state, onClose }: { state: UpdateState; onClose: () => void }) {
  const { version, supported, auto, step, next, percent, error } = state;
  const run = (work: Promise<unknown>) => void work.catch((e: Error) => toast.error(e.message));
  const main = !supported ? null
    : step === 'ready' ? <Button kind="primary" onClick={() => run(bridge.updates.install())}>Restart and install</Button>
    : next ? <Button kind="primary" busy={step === 'downloading'} onClick={() => run(bridge.updates.download())}>Download</Button>
    : <Button kind="primary" busy={step === 'checking'} onClick={() => run(bridge.updates.check())}>Look for a new version</Button>;
  return (
    <Dialog title={next ? `Slopflare ${next} is available` : 'About Slopflare'} onClose={onClose} footer={<><Button onClick={onClose}>{next ? 'Later' : 'Close'}</Button>{main}</>}>
      {next ? (
        <>
          <p>You have version {version}. {step === 'ready' ? 'The new version is downloaded. Slopflare closes, installs it and opens again.' : 'Nothing is installed before you say so.'}</p>
          {step === 'downloading' && <div className="update-bar" role="progressbar" aria-label="Download" aria-valuenow={percent ?? 0} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${percent ?? 0}%` }} /></div>}
          <p><button type="button" className="link go" onClick={() => bridge.openExternal(`${HOME}/releases/tag/v${next}`)}>What is new <ArrowUpRight size={13} /></button></p>
        </>
      ) : (
        <>
          <p>Version {version}. {step === 'current' && <span role="status">This is the newest version.</span>}</p>
          <p className="muted">An unofficial app for Cloudflare, not made or endorsed by Cloudflare. It is open source under the MIT license.</p>
          <p><button type="button" className="link go" onClick={() => bridge.openExternal(HOME)}>Source code on GitHub <ArrowUpRight size={13} /></button></p>
        </>
      )}
      {supported ? (
        <div className="setting update-setting">
          <div className="grow"><h3>Look for new versions</h3><p>Slopflare asks GitHub when it starts and twice a day. GitHub sees your IP address, but nothing about your Cloudflare account.</p></div>
          <Switch label="Look for new versions" checked={auto} onChange={(on) => run(bridge.updates.setAuto(on))} />
        </div>
      ) : <p className="small muted">This copy was not installed, so it does not update itself.</p>}
      <FormError error={error} />
    </Dialog>
  );
}
