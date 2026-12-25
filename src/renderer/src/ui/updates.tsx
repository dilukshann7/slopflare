import { ArrowUpRight, Download, RotateCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { UpdateState } from '../../../shared/types';
import { bridge } from '../lib/api';
import { mayLeave } from '../lib/leave';
import { Button, FormError, Switch } from './kit';
import { toast } from './toast';

export const HOME = 'https://github.com/dilukshann7/slopflare';

export function useUpdates() {
  const [state, setState] = useState<UpdateState>();
  useEffect(() => {
    const off = bridge.updates.onChange(setState);
    void bridge.updates.state().then(setState);
    return off;
  }, []);
  return state;
}

const run = (work: Promise<unknown>) => void work.catch((e: Error) => toast.error(e.message));

/** Stands in the header once there is a newer version. */
export function UpdateButton({ onClick }: { onClick: () => void }) {
  const { step, next, percent } = useUpdates() ?? {};
  if (!next) return null;
  return <Button className="update-btn" onClick={onClick}>{step === 'ready' ? <RotateCw size={14} /> : <Download size={14} />} {step === 'downloading' ? `Downloading ${percent ?? 0}%` : step === 'ready' ? 'Restart to update' : `Update to ${next}`}</Button>;
}

/** The next step, for the foot of the settings. */
export function UpdateAction({ state: { supported, step, next } }: { state: UpdateState }) {
  if (!supported) return null;
  // The installer ends the app soon after its start. So the question about unsaved text comes before it.
  if (step === 'ready') return <Button kind="primary" onClick={async () => { if (await mayLeave()) run(bridge.updates.install()); }}>Restart and install</Button>;
  if (next) return <Button kind="primary" busy={step === 'downloading'} onClick={() => run(bridge.updates.download())}>Download</Button>;
  return <Button kind="primary" busy={step === 'checking'} onClick={() => run(bridge.updates.check())}>Look for a new version</Button>;
}

export function UpdateSettings({ state: { version, supported, auto, step, next, percent, error } }: { state: UpdateState }) {
  return (
    <>
      {next ? (
        <>
          <h3>Slopflare {next} is available</h3>
          <p>You have version {version}. {step === 'ready' ? 'The new version is downloaded. Slopflare closes, installs it and opens again.' : 'Nothing is installed before you say so.'}</p>
          {step === 'downloading' && <div className="update-bar" role="progressbar" aria-label="Download" aria-valuenow={percent ?? 0} aria-valuemin={0} aria-valuemax={100}><span style={{ width: `${percent ?? 0}%` }} /></div>}
          <p><button type="button" className="link go" onClick={() => bridge.openExternal(`${HOME}/releases/tag/v${next}`)}>What is new <ArrowUpRight size={13} /></button></p>
        </>
      ) : <p>You have version {version}. {step === 'current' && <span role="status">This is the newest version.</span>}</p>}
      {supported ? (
        <div className="setting update-setting">
          <div className="grow"><h3>Look for new versions</h3><p>Slopflare asks GitHub when it starts and twice a day. GitHub sees your IP address, but nothing about your Cloudflare account.</p></div>
          <Switch label="Look for new versions" checked={auto} onChange={(on) => run(bridge.updates.setAuto(on))} />
        </div>
      ) : <p className="small muted">This copy was not installed, so it does not update itself.</p>}
      <FormError error={error} />
    </>
  );
}
